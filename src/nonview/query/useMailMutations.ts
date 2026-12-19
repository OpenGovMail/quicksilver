import { useMutation, useQueryClient } from "@tanstack/react-query";
import { messages as messagesAPI } from "../api/endpoints";
import { patchThread, removeThread } from "../cache/db";
import { mailKeys, mutationKeys } from "./keys";
import {
  type DraftData,
  type EmailData,
  type Thread,
  parseThreadID,
} from "./mailHelpers";
import type { FolderPageData } from "./mailQueries";
import { getClientForAccount } from "./sessionBridge";

function settleIfLast(
  queryClient: ReturnType<typeof useQueryClient>,
  accountId: string,
) {
  const mutationKey = mutationKeys.threadAction(accountId);
  if (queryClient.isMutating({ mutationKey }) === 1) {
    void queryClient.invalidateQueries({
      queryKey: mailKeys.folders(accountId),
    });
  }
}

async function resolveTrashTarget(
  client: ReturnType<typeof getClientForAccount>,
  messageIdOrSourceId: string,
  trashMailbox?: string,
): Promise<{ mailbox: string; uid: number }> {
  const parsed = parseThreadID(messageIdOrSourceId);
  if (parsed) return parsed;
  if (!trashMailbox) throw new Error("Trash mailbox not found");
  const { uid } = await messagesAPI.find(
    client,
    trashMailbox,
    messageIdOrSourceId,
  );
  return { mailbox: trashMailbox, uid };
}

export function useMarkThreadRead(accountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.threadAction(accountId),
    mutationFn: async ({
      threadId,
      read,
    }: {
      threadId: string;
      read: boolean;
    }) => {
      const parsed = parseThreadID(threadId);
      if (!parsed) throw new Error(`Invalid thread ID: ${threadId}`);
      const client = getClientForAccount(accountId);
      return messagesAPI.setFlags(
        client,
        parsed.mailbox,
        parsed.uid,
        ["\\Seen"],
        read,
      );
    },
    onMutate: async ({ threadId, read }) => {
      await queryClient.cancelQueries({
        queryKey: mailKeys.folders(accountId),
      });
      queryClient.setQueriesData<FolderPageData>(
        { queryKey: mailKeys.folders(accountId) },
        (old) =>
          old
            ? {
                ...old,
                threads: old.threads.map((t) =>
                  t.id === threadId
                    ? {
                        ...t,
                        unreadCount: read ? 0 : Math.max(t.unreadCount, 1),
                      }
                    : t,
                ),
              }
            : old,
      );
      void patchThread(accountId, threadId, { unreadCount: read ? 0 : 1 });
    },
    onSettled: () => settleIfLast(queryClient, accountId),
  });
}

export function useDeleteThread(accountId: string, trashMailbox?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.threadAction(accountId),
    mutationFn: async (threadId: string) => {
      const parsed = parseThreadID(threadId);
      if (!parsed) throw new Error(`Invalid thread ID: ${threadId}`);
      const client = getClientForAccount(accountId);
      return messagesAPI.remove(
        client,
        parsed.mailbox,
        parsed.uid,
        trashMailbox,
      );
    },
    onMutate: async (threadId) => {
      await queryClient.cancelQueries({
        queryKey: mailKeys.folders(accountId),
      });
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
    onSettled: () => settleIfLast(queryClient, accountId),
  });
}

export function useArchiveThread(accountId: string, archiveMailbox?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.threadAction(accountId),
    mutationFn: async (threadId: string) => {
      const parsed = parseThreadID(threadId);
      if (!parsed) throw new Error(`Invalid thread ID: ${threadId}`);
      const client = getClientForAccount(accountId);
      return messagesAPI.remove(
        client,
        parsed.mailbox,
        parsed.uid,
        archiveMailbox,
      );
    },
    onMutate: async (threadId) => {
      await queryClient.cancelQueries({
        queryKey: mailKeys.folders(accountId),
      });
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
    onSettled: () => settleIfLast(queryClient, accountId),
  });
}

export function useDeleteMessagePermanently(
  accountId: string,
  trashMailbox?: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.threadAction(accountId),
    mutationFn: async (messageIdOrSourceId: string) => {
      const client = getClientForAccount(accountId);
      const { mailbox, uid } = await resolveTrashTarget(
        client,
        messageIdOrSourceId,
        trashMailbox,
      );
      return messagesAPI.removePermanent(client, mailbox, uid);
    },
    onMutate: async (messageIdOrSourceId) => {
      await queryClient.cancelQueries({
        queryKey: mailKeys.folders(accountId),
      });
      if (parseThreadID(messageIdOrSourceId)) {
        queryClient.removeQueries({
          queryKey: mailKeys.message(accountId, messageIdOrSourceId),
        });
        void removeThread(accountId, messageIdOrSourceId);
      }
    },
    onSettled: () => settleIfLast(queryClient, accountId),
  });
}

export function useRestoreMessage(
  accountId: string,
  trashMailbox?: string,
  inboxMailbox = "INBOX",
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.threadAction(accountId),
    mutationFn: async (messageIdOrSourceId: string) => {
      const client = getClientForAccount(accountId);
      const { mailbox, uid } = await resolveTrashTarget(
        client,
        messageIdOrSourceId,
        trashMailbox,
      );
      return messagesAPI.remove(client, mailbox, uid, inboxMailbox);
    },
    onSettled: () => settleIfLast(queryClient, accountId),
  });
}

export function useSendEmail(accountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.sendEmail(accountId),
    mutationFn: async (data: EmailData) => {
      const client = getClientForAccount(accountId);
      return messagesAPI.send(client, {
        to: data.to,
        cc: data.cc,
        bcc: data.bcc,
        subject: data.subject,
        body_text: data.body,
        body_html: data.bodyHtml,
        in_reply_to: data.inReplyTo,
        references: data.references,
      });
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({
        queryKey: mailKeys.folderPage(accountId, "sent", 0),
      });
    },
  });
}

export function useSaveDraft(accountId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: mutationKeys.saveDraft(accountId),
    mutationFn: async (data: DraftData): Promise<Thread> => {
      const draft: Thread = {
        id: `local-${Date.now()}`,
        subject: data.subject || "(No subject)",
        participants: (data.to ?? []).map((a) => ({
          id: a.email.toLowerCase(),
          name: a.name || a.email,
          email: a.email,
        })),
        lastMessage: data.body || "",
        lastMessageTime: new Date().toISOString(),
        unreadCount: 0,
        hasAttachment: Boolean(data.attachments?.length),
        mailbox: "Drafts",
        uid: 0,
      };
      queryClient.setQueryData<FolderPageData>(
        mailKeys.folderPage(accountId, "drafts", 0),
        (old) => ({
          threads: [draft, ...(old?.threads ?? [])],
          total: (old?.total ?? 0) + 1,
          uidvalidity: old?.uidvalidity ?? 0,
        }),
      );
      return draft;
    },
  });
}
