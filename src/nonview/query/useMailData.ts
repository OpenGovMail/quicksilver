import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";
import { useAccount } from "../core/AccountContext";
import { type FolderRole, mailKeys } from "./keys";
import {
  PAGE_SIZE,
  type Participant,
  type Thread,
  groupThreadsBySubject,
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

  const [pages, setPages] = useState<Partial<Record<FolderRole, number>>>({});
  const [cursors, setCursors] = useState<
    Partial<Record<FolderRole, (number | undefined)[]>>
  >({});
  const canFetch = isAuthenticated && Boolean(accountId);
  const mbQuery = useQuery({
    ...mailboxesQueryOptions(accountId),
    enabled: canFetch,
  });

  const roles = useMemo(() => resolveRoles(mbQuery.data ?? []), [mbQuery.data]);

  const inboxPage = pages.inbox ?? 0;
  const inboxBefore = cursors.inbox?.[inboxPage];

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
    const combined: Thread[] = [
      ...(inboxQuery.data?.threads ?? []),
      ...(sentQuery.data?.threads ?? []),
      ...(trashQuery.data?.threads ?? []).map((t) => ({ ...t, inTrash: true })),
    ];
    return groupThreadsBySubject(combined);
  }, [inboxQuery.data, sentQuery.data, trashQuery.data]);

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

  const nextPage = useCallback(
    (role: FolderRole) => {
      if (role !== "inbox") return;
      const nextBefore = inboxQuery.data?.nextBefore;
      if (!nextBefore) return;
      const next = inboxPage + 1;
      setCursors((prev) => {
        const list = [...(prev.inbox ?? [undefined])];
        list[next] = nextBefore;
        return { ...prev, inbox: list };
      });
      setPages((prev) => ({ ...prev, inbox: next }));
    },
    [inboxPage, inboxQuery.data?.nextBefore],
  );

  const prevPage = useCallback(
    (role: FolderRole) => {
      if (role !== "inbox" || inboxPage <= 0) return;
      setPages((prev) => ({ ...prev, inbox: inboxPage - 1 }));
    },
    [inboxPage],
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
    total: inboxQuery.data?.total ?? emailThreads.length,
    pageSize: PAGE_SIZE,
    nextPage,
    prevPage,
    refresh,
    getThread,
    fetchAttachment,
    downloadAttachment,
  };
}
