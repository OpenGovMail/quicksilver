import { noop } from "@tanstack/react-query";
import { replace, type LoaderFunctionArgs } from "react-router";
import { readThreads, readUidValidity } from "../cache/db";
import { mailKeys } from "./keys";
import { ACTIVE_ROLES, resolveRoles } from "./mailHelpers";
import {
  findSourceThreadIdsInCache,
  folderPageQueryOptions,
  mailboxesQueryOptions,
  messageBodyQueryOptions,
} from "./mailQueries";
import { queryClient } from "./queryClient";
import { getAuthenticatedAccountId } from "./sessionBridge";

export async function mailLoader() {
  const accountId = getAuthenticatedAccountId();
  if (!accountId) return replace("/login");

  // Hydrate page 0 from Dexie immediately so inbox paints with zero spinner.
  await Promise.all(
    ACTIVE_ROLES.map(async (role) => {
      const key = mailKeys.folderPage(accountId, role, 0);
      if (queryClient.getQueryData(key)) return;

      const [threads, uidvalidity] = await Promise.all([
        readThreads(accountId, role),
        readUidValidity(accountId, role),
      ]);
      if (threads.length > 0) {
        queryClient.setQueryData(key, {
          threads,
          total: threads.length,
          uidvalidity,
        });
      }
    }),
  );

  // Fetch mailboxes (returns cached data if present via staleTime: "static")
  // then force ONE delta sync per active folder (staleTime: 0 overrides Infinity
  // for this call only so real `total` and `nextBefore` always sync on boot).
  void queryClient
    .query({
      ...mailboxesQueryOptions(accountId),
      staleTime: "static",
    })
    .then((mbs) => {
      const roles = resolveRoles(mbs);
      for (const role of ACTIVE_ROLES) {
        const mailboxName = roles[role];
        if (!mailboxName) continue;
        void queryClient
          .query({
            ...folderPageQueryOptions(accountId, role, mailboxName, 0),
            staleTime: 0,
          })
          .catch(noop);
      }
    })
    .catch(noop);

  return null;
}

export async function threadLoader({ params }: LoaderFunctionArgs) {
  const accountId = getAuthenticatedAccountId();
  const threadId = params.threadId;
  if (!accountId) return replace("/login");
  if (!threadId) return { threadId: "" };

  // Non-blocking prefetch for all IMAP messages inside this grouped thread.
  const sourceIds = findSourceThreadIdsInCache(accountId, threadId);
  for (const sid of sourceIds) {
    void queryClient.query(messageBodyQueryOptions(accountId, sid)).catch(noop);
  }

  return { threadId };
}
