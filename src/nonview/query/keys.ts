export type FolderRole = "inbox" | "sent" | "drafts" | "trash" | "archive";

export const mailKeys = {
  all: ["quicksilver"] as const,
  account: (accountId: string) => [...mailKeys.all, accountId] as const,

  mailboxes: (accountId: string) =>
    [...mailKeys.account(accountId), "mailboxes"] as const,

  folders: (accountId: string) =>
    [...mailKeys.account(accountId), "folder"] as const,
  folder: (accountId: string, role: FolderRole) =>
    [...mailKeys.folders(accountId), role] as const,
  folderPage: (accountId: string, role: FolderRole, page: number) =>
    [...mailKeys.folder(accountId, role), { page }] as const,

  messages: (accountId: string) =>
    [...mailKeys.account(accountId), "message"] as const,
  message: (accountId: string, sourceThreadId: string) =>
    [...mailKeys.messages(accountId), sourceThreadId] as const,

  attachments: (accountId: string) =>
    [...mailKeys.account(accountId), "attachment"] as const,
  attachment: (
    accountId: string,
    sourceThreadId: string,
    attachmentId: string,
  ) =>
    [...mailKeys.attachments(accountId), sourceThreadId, attachmentId] as const,
} as const;

export const mutationKeys = {
  threadAction: (accountId: string) =>
    [...mailKeys.account(accountId), "thread-action"] as const,
  sendEmail: (accountId: string) =>
    [...mailKeys.account(accountId), "send"] as const,
  saveDraft: (accountId: string) =>
    [...mailKeys.account(accountId), "save-draft"] as const,
} as const;
