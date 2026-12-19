import { noop, useQuery, useQueryClient } from "@tanstack/react-query";
import { startTransition, useCallback, useMemo, useState } from "react";
import { useAccount } from "../core/AccountContext";
import { type FolderRole, mailKeys } from "./keys";
import {
  PAGE_SIZE,
  type Participant,
  type Thread,
  groupThreadsBySubject,
  normalizeSubject,
  resolveRoles,
} from "./mailHelpers";
import {
  attachmentQueryOptions,
  folderPageQueryOptions,
  mailboxesQueryOptions,
} from "./mailQueries";

export function useMailboxData() {
  const { activeAccount, isAuthenticated } = useAccount();
  const accountId = activeAccount?.id ?? "";
  const queryClient = useQueryClient();

  // Pager state scoped to accountId so switching accounts resets to page 0 without an effect.
  const [pager, setPager] = useState<{
    accountId: string;
    page: number;
    cursors: (number | undefined)[];
  }>({ accountId: "", page: 0, cursors: [undefined] });

  const inboxPage = pager.accountId === accountId ? pager.page : 0;
  const inboxCursors =
    pager.accountId === accountId ? pager.cursors : [undefined];
  const inboxBefore = inboxCursors[inboxPage];

  const canFetch = isAuthenticated && Boolean(accountId);
  const mbQuery = useQuery({
    ...mailboxesQueryOptions(accountId),
    enabled: canFetch,
  });

  const roles = useMemo(() => resolveRoles(mbQuery.data ?? []), [mbQuery.data]);

  const inboxQuery = useQuery({
    ...folderPageQueryOptions(
      accountId,
      "inbox",
      roles.inbox ?? "INBOX",
      inboxPage,
      inboxBefore,
    ),
    enabled: canFetch && Boolean(roles.inbox),
  });

  const sentQuery = useQuery({
    ...folderPageQueryOptions(accountId, "sent", roles.sent ?? "Sent", 0),
    enabled: canFetch && Boolean(roles.sent),
  });

  const draftsQuery = useQuery({
    ...folderPageQueryOptions(accountId, "drafts", roles.drafts ?? "Drafts", 0),
    enabled: canFetch && Boolean(roles.drafts),
  });

  const trashQuery = useQuery({
    ...folderPageQueryOptions(accountId, "trash", roles.trash ?? "Trash", 0),
    enabled: canFetch && Boolean(roles.trash),
  });

  const emailThreads = useMemo(() => {
    const inboxThreads = inboxQuery.data?.threads ?? [];
    const sentThreads = sentQuery.data?.threads ?? [];
    const trashThreads = (trashQuery.data?.threads ?? []).map((t) => ({
      ...t,
      inTrash: true,
    }));

    // On page 0 show the full unified conversation view.
    // On page > 0 only merge Sent/Trash replies that match a subject on this page
    // so today's emails don't pollute older pages.
    if (inboxPage === 0) {
      return groupThreadsBySubject([
        ...inboxThreads,
        ...sentThreads,
        ...trashThreads,
      ]);
    }

    const pageSubjects = new Set(
      inboxThreads.map((t) => normalizeSubject(t.subject)),
    );
    return groupThreadsBySubject([
      ...inboxThreads,
      ...sentThreads.filter((t) =>
        pageSubjects.has(normalizeSubject(t.subject)),
      ),
      ...trashThreads.filter((t) =>
        pageSubjects.has(normalizeSubject(t.subject)),
      ),
    ]);
  }, [inboxQuery.data, sentQuery.data, trashQuery.data, inboxPage]);

  const contacts = useMemo<Participant[]>(() => {
    const map = new Map<string, Participant>();
    for (const t of emailThreads) {
      for (const p of t.participants) {
        if (p.email && !map.has(p.email.toLowerCase())) {
          map.set(p.email.toLowerCase(), p);
        }
      }
    }
    return Array.from(map.values());
  }, [emailThreads]);

  const unreadCount = useMemo(
    () => emailThreads.reduce((sum, t) => sum + t.unreadCount, 0),
    [emailThreads],
  );

  const getThread = useCallback(
    (id: string) =>
      emailThreads.find((t) => t.id === id || t.sourceThreadIds?.includes(id)),
    [emailThreads],
  );

  const refresh = useCallback(async () => {
    if (!accountId) return;
    await queryClient.invalidateQueries({
      queryKey: mailKeys.folders(accountId),
    });
  }, [queryClient, accountId]);

  // Derive cursor from server `nextBefore` OR oldest UID on the current page.
  const nextBefore = useMemo(() => {
    const data = inboxQuery.data;
    if (!data) return undefined;
    if (data.nextBefore) return data.nextBefore;
    if (data.threads.length === 0) return undefined;
    if (data.total > (inboxPage + 1) * PAGE_SIZE) {
      return Math.min(...data.threads.map((t) => t.uid));
    }
    return undefined;
  }, [inboxQuery.data, inboxPage]);

  const prefetchNextPage = useCallback(() => {
    if (!accountId || !roles.inbox || !nextBefore) return;
    void queryClient
      .query(
        folderPageQueryOptions(
          accountId,
          "inbox",
          roles.inbox,
          inboxPage + 1,
          nextBefore,
        ),
      )
      .catch(noop);
  }, [queryClient, accountId, roles.inbox, inboxPage, nextBefore]);

  const nextPage = useCallback(
    (role: FolderRole) => {
      if (role !== "inbox" || !nextBefore) return;
      startTransition(() => {
        setPager((prev) => {
          const baseCursors =
            prev.accountId === accountId ? prev.cursors : [undefined];
          const basePage = prev.accountId === accountId ? prev.page : 0;
          const next = basePage + 1;
          const list = [...baseCursors];
          list[next] = nextBefore;
          return { accountId, page: next, cursors: list };
        });
      });
    },
    [accountId, nextBefore],
  );

  const prevPage = useCallback(
    (role: FolderRole) => {
      if (role !== "inbox" || inboxPage <= 0) return;
      startTransition(() => {
        setPager((prev) => {
          if (prev.accountId !== accountId || prev.page <= 0) return prev;
          return { ...prev, page: prev.page - 1 };
        });
      });
    },
    [accountId, inboxPage],
  );

  const fetchAttachment = useCallback(
    (sourceThreadId: string, attachmentId: string) =>
      queryClient.query(
        attachmentQueryOptions(accountId, sourceThreadId, attachmentId),
      ),
    [queryClient, accountId],
  );

  const downloadAttachment = useCallback(
    async (
      sourceThreadId: string,
      attachmentId: string,
      filename = "attachment",
    ) => {
      const blob = await fetchAttachment(sourceThreadId, attachmentId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
    [fetchAttachment],
  );

  return {
    accountId,
    roles,
    mailboxes: mbQuery.data ?? [],
    threads: inboxQuery.data?.threads ?? [],
    emailThreads,
    sentThreads: sentQuery.data?.threads ?? [],
    drafts: draftsQuery.data?.threads ?? [],
    trashedThreads: trashQuery.data?.threads ?? [],
    contacts,
    unreadCount,
    loading: mbQuery.isPending || inboxQuery.isPending,
    pageLoading: inboxQuery.isPlaceholderData && inboxQuery.isFetching,
    error: (inboxQuery.error as Error | null)?.message ?? null,
    page: inboxPage,
    total: inboxQuery.data?.total ?? 0,
    pageSize: PAGE_SIZE,
    hasMore: Boolean(nextBefore),
    nextPage,
    prevPage,
    prefetchNextPage,
    refresh,
    getThread,
    fetchAttachment,
    downloadAttachment,
  };
}
