import { useMutation, useQueryClient } from "@tanstack/react-query";
import { messages as messagesAPI } from "../api/endpoints";
import { patchThread, removeThread } from "../cache/db";
import { parseThreadID } from "../core/DataContext";
import { type FolderPageData } from "./mailQueries";
import { mailKeys, mutationKeys } from "./keys";
import { getClientForAccount } from "./sessionBridge";

export function useMarkThreadRead(accountId: string) {
  const queryClient = useQueryClient();
  const mutationKey = mutationKeys.threadAction(accountId);

  return useMutation({
    mutationKey,
    mutationFn: async ({ threadId, read }: { threadId: string; read: boolean }) => {
      const parsed = parseThreadID(threadId);
      if (!parsed) throw new Error("Invalid thread ID");
      const client = getClientForAccount(accountId);
      return messagesAPI.setFlags(client, parsed.mailbox, parsed.uid, ["\\Seen"], read);
    },
    onMutate: async ({ threadId, read }) => {
      // Prevent any in-flight delta sync from overwriting our optimistic state
      await queryClient.cancelQueries({ queryKey: mailKeys.folders(accountId) });

      queryClient.setQueriesData<FolderPageData>(
        { queryKey: mailKeys.folders(accountId) },
        (old) => {
          if (!old) return old;
          return {
            ...old,
            threads: old.threads.map((t) =>
              t.id === threadId ? { ...t, unreadCount: read ? 0 : Math.max(t.unreadCount, 1) } : t,
            ),
          };
        },
      );

      void patchThread(accountId, threadId, { unreadCount: read ? 0 : 1 });
    },
    onSettled: () => {
      // Gate reconciliation to the LAST mutation in a rapid burst (TkDodo #29)
      if (queryClient.isMutating({ mutationKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey: mailKeys.folders(accountId) });
      }
    },
  });
}

export function useDeleteThread(accountId: string, trashMailbox?: string) {
  const queryClient = useQueryClient();
  const mutationKey = mutationKeys.threadAction(accountId);

  return useMutation({
    mutationKey,
    mutationFn: async (threadId: string) => {
      const parsed = parseThreadID(threadId);
      if (!parsed) throw new Error("Invalid thread ID");
      const client = getClientForAccount(accountId);
      return messagesAPI.remove(client, parsed.mailbox, parsed.uid, trashMailbox);
    },
    onMutate: async (threadId) => {
      await queryClient.cancelQueries({ queryKey: mailKeys.folders(accountId) });

      queryClient.setQueriesData<FolderPageData>(
        { queryKey: mailKeys.folder(accountId, "inbox") },
        (old) =>
          old
            ? {
                ...old,
                threads: old.threads.filter((t) => t.id !== threadId),
                total: Math.max(0, old.total - 1),
              }
            : old,
      );

      void removeThread(accountId, threadId);
    },
    onSettled: () => {
      if (queryClient.isMutating({ mutationKey }) === 1) {
        void queryClient.invalidateQueries({ queryKey: mailKeys.folders(accountId) });
      }
    },
  });
}