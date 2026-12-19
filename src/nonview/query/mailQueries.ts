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
import type { Thread, ThreadMessage } from "../core/DataContext";
import { parseBody } from "../core/messageParser";
import { type FolderRole, mailKeys } from "./keys";
import { getClientForAccount } from "./sessionBridge";

export const PAGE_SIZE = 50;

export interface FolderPageData {
  threads: Thread[];
  total: number;
  uidvalidity: number;
  nextBefore?: number;
}

// Track SSE status outside React so refetchOnWindowFocus can read it dynamically
let sseConnected = false;
export const setSSEConnected = (connected: boolean) => {
  sseConnected = connected;
};

/** Mailbox list — rarely changes */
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

/**
 * Folder list (page 0 supports IMAP delta sync via uidvalidity + Dexie!)
 * Reuse your existing resolveRoles, envelopeToThread, and applyDelta helpers.
 */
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

      // Page 0: try fast delta sync against Dexie cache first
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
            );
            await Promise.all([
              writeThreads(accountId, role, merged),
              writeUidValidity(accountId, role, delta.uidvalidity),
            ]);
            return {
              threads: merged,
              total: delta.total,
              uidvalidity: delta.uidvalidity,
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

      return {
        threads,
        total: res.total ?? threads.length,
        uidvalidity: res.uidvalidity ?? 0,
        nextBefore: res.next_before,
      };
    },
    // While SSE is connected, rely on push-triggered invalidations instead of polling
    staleTime: Infinity,
    // Only refetch on tab focus if SSE dropped!
    refetchOnWindowFocus: () => !sseConnected,
    // Keep previous page visible while clicking Newer/Older
    placeholderData: (prev) => prev,
  });

/**
 * Message body — immutable once delivered!
 * Checks Dexie FIRST so previously opened messages never hit IMAP again.
 */
export const messageBodyQueryOptions = (
  accountId: string,
  sourceThreadId: string,
) =>
  queryOptions({
    queryKey: mailKeys.message(accountId, sourceThreadId),
    queryFn: async ({ signal }): Promise<ThreadMessage> => {
      // L2 disk hit (Dexie) -> O(1) instant return, zero network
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
      // Off-main-thread HTML -> plain text parsing via your existing Web Worker
      const content = await parseBody(raw.body_text, raw.body_html);
      const msg = messageToThreadMessage(raw, content, sourceThreadId);

      // Fire-and-forget L2 write (never block render if quota is full)
      void writeBody(accountId, sourceThreadId, msg).catch(() => {});
      return msg;
    },
    // Message content is immutable (only flags change, which live on folder/local patch)
    staleTime: Infinity,
    gcTime: 30 * 60_000,
  });

/** Attachment Blob — immutable once sent */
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
    gcTime: 10 * 60_000, // Bound Blob memory usage
  });
