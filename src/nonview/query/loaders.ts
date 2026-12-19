import type { LoaderFunctionArgs } from "react-router";
import { readThreads, readUidValidity } from "../cache/db";
import type { FolderRole } from "./keys";
import {
  folderPageQueryOptions,
  mailboxesQueryOptions,
  messageBodyQueryOptions,
} from "./mailQueries";
import { queryClient } from "./queryClient";
import { getActiveAccountId } from "./sessionBridge";

const ACTIVE_ROLES: FolderRole[] = ["inbox", "sent", "drafts"];

/**
 * Mail layout loader:
 * 1) Hydrate page 0 from Dexie IMMEDIATELY (few ms) so inbox renders with zero flash.
 * 2) Trigger delta sync in parallel — don't block the entire shell on slow IMAP!
 */
export async function mailLoader() {
  const accountId = getActiveAccountId();
  if (!accountId) return null;

  // Seed in-memory cache from Dexie if empty (instant first paint)
  await Promise.all(
    ACTIVE_ROLES.map(async (role) => {
      const opts = folderPageQueryOptions(
        accountId,
        role,
        role.toUpperCase(),
        0,
      );
      if (queryClient.getQueryData(opts.queryKey)) return;

      const [threads, uidvalidity] = await Promise.all([
        readThreads(accountId, role),
        readUidValidity(accountId, role),
      ]);
      if (threads.length > 0) {
        queryClient.setQueryData(opts.queryKey, {
          threads,
          total: threads.length,
          uidvalidity,
        });
      }
    }),
  );

  // Fire-and-forget mailbox list + delta syncs (or `await ensureQueryData` if Dexie was empty)
  void queryClient
    .ensureQueryData(mailboxesQueryOptions(accountId))
    .then((mbs) => {
      const roles = resolveRoles(mbs);
      for (const role of ACTIVE_ROLES) {
        const name = roles[role];
        if (name) {
          void queryClient.prefetchQuery(
            folderPageQueryOptions(accountId, role, name, 0),
          );
        }
      }
    })
    .catch(() => {});

  return null;
}

/**
 * Thread loader:
 * - On desktop split-pane, DO NOT hard-block navigation if a message is cold on IMAP;
 *   kick off prefetchQuery in parallel and let ThreadPage render header + MessageSkeleton.
 * - If the message IS already in memory or Dexie (via hover prefetch!), useQueries resolves
 *   immediately with zero loading flash.
 */
export async function threadLoader({ params }: LoaderFunctionArgs) {
  const accountId = getActiveAccountId();
  const threadId = params.threadId;
  if (!accountId || !threadId) return { threadId: threadId ?? "" };

  const sourceIds = findSourceThreadIdsInCache(accountId, threadId) ?? [
    threadId,
  ];
  for (const sid of sourceIds) {
    void queryClient.prefetchQuery(messageBodyQueryOptions(accountId, sid));
  }

  return { threadId };
}
