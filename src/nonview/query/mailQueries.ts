import { queryOptions } from "@tanstack/react-query";
import {
  mailboxes as mailboxesAPI,
  messages as messagesAPI,
} from "../api/endpoints";
import type { Mailbox } from "../api/types";
import {
  readBody,
  readThreads,
  readUidValidity,
  writeBody,
  writeThreads,
  writeUidValidity,
} from "../cache/db";
import { parseBody } from "../core/messageParser";
import { type FolderRole, mailKeys } from "./keys";
import {
  PAGE_SIZE,
  type Thread,
  type ThreadMessage,
  applyDeltaToThreads,
  envelopeToThread,
  groupThreadsBySubject,
  messageToThreadMessage,
  parseThreadID,
} from "./mailHelpers";
import { queryClient } from "./queryClient";
import { getClientForAccount } from "./sessionBridge";

export interface FolderPageData {
  threads: Thread[];
  total: number;
  uidvalidity: number;
  nextBefore?: number;
}

function getLowestUid(threads: Thread[]): number | undefined {
  if (threads.length === 0) return undefined;
  let min = threads[0].uid;
  for (let i = 1; i < threads.length; i++) {
    if (threads[i].uid < min) min = threads[i].uid;
  }
  return min;
}

let sseConnected = false;
const sseListeners = new Set<() => void>();

export const getSSEConnected = () => sseConnected;

export const subscribeSSEConnected = (listener: () => void) => {
  sseListeners.add(listener);
  return () => sseListeners.delete(listener);
};

export const setSSEConnected = (connected: boolean) => {
  if (sseConnected === connected) return;
  sseConnected = connected;
  sseListeners.forEach((listener) => {
    listener();
  });
};

export const mailboxesQueryOptions = (accountId: string) =>
  queryOptions({
    queryKey: mailKeys.mailboxes(accountId),
    queryFn: async ({ signal }): Promise<Mailbox[]> => {
      const client = getClientForAccount(accountId);
      const res = await mailboxesAPI.list(client, signal);
      return res.mailboxes;
    },
    staleTime: 10 * 60_000,
    gcTime: 60 * 60_000,
  });

export const folderPageQueryOptions = (
  accountId: string,
  role: FolderRole,
  mailboxName: string,
  page: number,
  before?: number,
) =>
  queryOptions({
    queryKey: mailKeys.folderPage(accountId, role, page),
    queryFn: async ({ signal }): Promise<FolderPageData> => {
      const client = getClientForAccount(accountId);

      // Page 0: run IMAP delta sync against Dexie cache when uidvalidity is known
      if (page === 0) {
        const [cachedThreads, savedUidValidity] = await Promise.all([
          readThreads(accountId, role),
          readUidValidity(accountId, role),
        ]);

        if (cachedThreads.length > 0 && savedUidValidity > 0) {
          const delta = await mailboxesAPI.changes(
            client,
            mailboxName,
            {
              uidvalidity: savedUidValidity,
              known: cachedThreads.map((t) => t.uid),
              limit: PAGE_SIZE,
            },
            signal,
          );

          if (!delta.resync) {
            const merged = applyDeltaToThreads(
              cachedThreads,
              delta,
              mailboxName,
              PAGE_SIZE,
            );
            await Promise.all([
              writeThreads(accountId, role, merged),
              writeUidValidity(accountId, role, delta.uidvalidity),
            ]);
            const nextBefore =
              delta.total > merged.length ? getLowestUid(merged) : undefined;
            return {
              threads: merged,
              total: delta.total,
              uidvalidity: delta.uidvalidity,
              nextBefore,
            };
          }
        }
      }

      // Cold cache, pagination (page > 0), or server requested full resync
      const res = await mailboxesAPI.listMessages(
        client,
        mailboxName,
        { limit: PAGE_SIZE, before },
        signal,
      );
      const threads = res.messages.map((env) =>
        envelopeToThread(env, mailboxName),
      );

      if (page === 0) {
        await Promise.all([
          writeThreads(accountId, role, threads),
          res.uidvalidity
            ? writeUidValidity(accountId, role, res.uidvalidity)
            : Promise.resolve(),
        ]);
      }

      const total = res.total ?? (page + 1) * threads.length;
      const nextBefore =
        res.next_before ??
        (total > (page + 1) * PAGE_SIZE || threads.length >= PAGE_SIZE
          ? getLowestUid(threads)
          : undefined);

      return {
        threads,
        total,
        uidvalidity: res.uidvalidity ?? 0,
        nextBefore,
      };
    },
    // Keep Infinity (NOT "static") so SSE invalidations & manual refresh still trigger delta sync
    staleTime: Infinity,
    refetchOnWindowFocus: () => (!sseConnected ? "always" : false),
    refetchOnReconnect: () => (!sseConnected ? "always" : false),
    // Keep previous page ONLY within the same account & folder (prevents cross-account flash!)
    placeholderData: (prev, prevQuery) =>
      prevQuery?.queryKey[1] === accountId && prevQuery?.queryKey[3] === role
        ? prev
        : undefined,
  });

export const messageBodyQueryOptions = (
  accountId: string,
  sourceThreadId: string,
) =>
  queryOptions({
    queryKey: mailKeys.message(accountId, sourceThreadId),
    queryFn: async ({ signal }): Promise<ThreadMessage> => {
      const cached = await readBody(accountId, sourceThreadId);
      if (cached) return cached;

      const parsed = parseThreadID(sourceThreadId);
      if (!parsed) throw new Error(`Invalid thread ID: ${sourceThreadId}`);

      const client = getClientForAccount(accountId);
      const raw = await messagesAPI.get(
        client,
        parsed.mailbox,
        parsed.uid,
        signal,
      );
      const content = await parseBody(raw.body_text, raw.body_html);
      const msg = messageToThreadMessage(raw, content, sourceThreadId);

      void writeBody(accountId, sourceThreadId, msg).catch(() => {});
      return msg;
    },
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });

export const attachmentQueryOptions = (
  accountId: string,
  sourceThreadId: string,
  attachmentId: string,
) =>
  queryOptions({
    queryKey: mailKeys.attachment(accountId, sourceThreadId, attachmentId),
    queryFn: async ({ signal }): Promise<Blob> => {
      const parsed = parseThreadID(sourceThreadId);
      if (!parsed) throw new Error(`Invalid thread ID: ${sourceThreadId}`);
      const client = getClientForAccount(accountId);
      return messagesAPI.attachment(
        client,
        parsed.mailbox,
        parsed.uid,
        attachmentId,
        signal,
      );
    },
    staleTime: Infinity,
    gcTime: 10 * 60_000,
  });

/** Helper for loaders & hover prefetch: resolve all member IDs of a grouped thread from cache */
export function findSourceThreadIdsInCache(
  accountId: string,
  threadId: string,
): string[] {
  const entries = queryClient.getQueriesData<FolderPageData>({
    queryKey: mailKeys.folders(accountId),
  });

  const combined: Thread[] = [];
  for (const [key, data] of entries) {
    if (!data?.threads) continue;
    const role = key[3];
    const inTrash = role === "trash";
    for (const t of data.threads) {
      combined.push(inTrash ? { ...t, inTrash: true } : t);
    }
  }

  const grouped = groupThreadsBySubject(combined);
  const match = grouped.find(
    (t) => t.id === threadId || t.sourceThreadIds?.includes(threadId),
  );
  return match?.sourceThreadIds?.length ? match.sourceThreadIds : [threadId];
}
