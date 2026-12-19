import type {
  Address,
  AttachmentMeta,
  Envelope,
  Mailbox,
  MailboxDelta,
  Message,
} from "../api/types";
import type { FolderRole } from "./keys";

export interface Participant {
  id: string;
  name: string;
  email: string;
}

export interface Thread {
  id: string;
  subject: string;
  participants: Participant[];
  lastMessage: string;
  lastMessageTime: string;
  unreadCount: number;
  hasAttachment: boolean;
  mailbox: string;
  uid: number;
  sourceThreadIds?: string[];
  inTrash?: boolean;
  isTrashed?: boolean;
}

export interface ThreadMessage {
  id: string;
  sourceThreadId?: string;
  content: string;
  contentHtml?: string;
  sender: Participant;
  to?: Participant[];
  cc?: Participant[];
  timestamp: string;
  isRead: boolean;
  attachments?: AttachmentMeta[];
  deleted?: boolean;
}

export interface DraftData {
  subject?: string;
  to?: Address[];
  body?: string;
  attachments?: unknown[];
}

export interface EmailData {
  subject: string;
  to: Address[];
  cc?: Address[];
  bcc?: Address[];
  body: string;
  bodyHtml?: string;
  attachments?: unknown[];
  inReplyTo?: string;
  references?: string[];
}

export const PAGE_SIZE = 50;

export const ACTIVE_ROLES: FolderRole[] = ["inbox", "sent", "drafts"];

export const ROLE_NAMES: Record<FolderRole, string[]> = {
  inbox: ["INBOX"],
  sent: ["Sent", "Sent Items", "[Gmail]/Sent Mail"],
  drafts: ["Drafts", "[Gmail]/Drafts"],
  trash: ["Trash", "Deleted Items", "[Gmail]/Trash"],
  archive: ["Archive", "Archives", "All Mail", "[Gmail]/All Mail"],
};

/**
 * Resolves actual IMAP mailbox names served by the provider against ROLE_NAMES.
 * Prefers explicit server `role` metadata when present.
 */
export function resolveRoles(list: Mailbox[]): Partial<Record<FolderRole, string>> {
  const result: Partial<Record<FolderRole, string>> = {};
  const byLower = new Map(list.map((m) => [m.name.toLowerCase(), m.name]));

  for (const mb of list) {
    if (
      mb.role === "inbox" ||
      mb.role === "sent" ||
      mb.role === "drafts" ||
      mb.role === "trash" ||
      mb.role === "archive"
    ) {
      result[mb.role] = mb.name;
    }
  }

  for (const [role, candidates] of Object.entries(ROLE_NAMES) as [
    FolderRole,
    string[],
  ][]) {
    if (result[role]) continue;
    for (const candidate of candidates) {
      const hit = byLower.get(candidate.toLowerCase());
      if (hit) {
        result[role] = hit;
        break;
      }
    }
  }

  return result;
}

/**
 * Encodes `(mailbox, uid)` into a thread ID.
 * KEEP THIS FORMAT IDENTICAL to your original DataContext.tsx so Dexie keys stay valid!
 */
export function makeThreadId(mailbox: string, uid: number): string {
  return `${mailbox}:${uid}`;
}

/**
 * Parses a thread ID back into `{ mailbox, uid }`.
 * Uses `lastIndexOf(":")` so mailbox names containing colons remain safe.
 * KEEP THIS FORMAT IDENTICAL to your original DataContext.tsx!
 */
export function parseThreadID(
  id: string,
): { mailbox: string; uid: number } | null {
  const sep = id.lastIndexOf(":");
  if (sep <= 0) return null;
  const mailbox = id.slice(0, sep);
  const uidStr = id.slice(sep + 1);
  const uid = Number(uidStr);
  if (!mailbox || !Number.isInteger(uid) || uid <= 0) return null;
  return { mailbox, uid };
}

export function addressesToParticipants(
  addrs?: Address[],
): Participant[] | undefined {
  if (!addrs?.length) return undefined;
  return addrs.map((a) => ({
    id: a.email.toLowerCase(),
    name: a.name?.trim() || a.email,
    email: a.email,
  }));
}

export function envelopeToThread(env: Envelope, mailbox: string): Thread {
  const isSeen = (env.flags || []).some((f) => f.toLowerCase() === "\\seen");
  const participants =
    addressesToParticipants(env.from) ??
    addressesToParticipants(env.to) ??
    [];

  return {
    id: makeThreadId(mailbox, env.uid),
    subject: env.subject || "(No subject)",
    participants,
    lastMessage: env.preview || "",
    lastMessageTime: env.date,
    unreadCount: isSeen ? 0 : 1,
    hasAttachment: Boolean(env.has_attachments),
    mailbox,
    uid: env.uid,
  };
}

export function messageToThreadMessage(
  m: Message,
  content: string,
  sourceThreadId?: string,
): ThreadMessage {
  const senderAddr = m.from?.[0];
  const sender: Participant = senderAddr
    ? {
        id: senderAddr.email.toLowerCase(),
        name: senderAddr.name?.trim() || senderAddr.email,
        email: senderAddr.email,
      }
    : { id: "unknown", name: "Unknown", email: "" };

  const isSeen = (m.flags || []).some((f) => f.toLowerCase() === "\\seen");

  return {
    id: m.message_id || `msg-${m.uid}`,
    sourceThreadId,
    content,
    contentHtml: m.body_html,
    sender,
    to: addressesToParticipants(m.to),
    cc: addressesToParticipants(m.cc),
    timestamp: m.date,
    isRead: isSeen,
    attachments: m.attachments,
  };
}

export const byTimestampAsc = (
  a: { timestamp: string },
  b: { timestamp: string },
): number => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();

export const byLastMessageDesc = (
  a: { lastMessageTime: string },
  b: { lastMessageTime: string },
): number =>
  new Date(b.lastMessageTime).getTime() - new Date(a.lastMessageTime).getTime();

/**
 * Merges an IMAP MailboxDelta (`added`, `flags`, `removed`) into the cached thread list.
 * Drops removed UIDs, updates unread flags in place, upserts newly arrived envelopes,
 * sorts newest-first, and caps page 0 to `limit`.
 */
export function applyDeltaToThreads(
  existing: Thread[],
  delta: MailboxDelta,
  mailbox: string,
  limit = PAGE_SIZE,
): Thread[] {
  const removed = new Set(delta.removed ?? []);
  const flagUpdates = new Map<number, string[]>();
  for (const f of delta.flags ?? []) {
    flagUpdates.set(f.uid, f.flags);
  }

  const byUid = new Map<number, Thread>();

  for (const t of existing) {
    if (removed.has(t.uid)) continue;
    const updatedFlags = flagUpdates.get(t.uid);
    if (updatedFlags) {
      const isSeen = updatedFlags.some((f) => f.toLowerCase() === "\\seen");
      byUid.set(t.uid, { ...t, unreadCount: isSeen ? 0 : 1 });
    } else {
      byUid.set(t.uid, t);
    }
  }

  for (const env of delta.added ?? []) {
    if (removed.has(env.uid)) continue;
    byUid.set(env.uid, envelopeToThread(env, mailbox));
  }

  return Array.from(byUid.values()).sort(byLastMessageDesc).slice(0, limit);
}

export function normalizeSubject(subject: string): string {
  let s = (subject || "").trim().toLowerCase();
  const prefixRe = /^(re|fwd|fw)\s*:\s*/i;
  while (prefixRe.test(s)) {
    s = s.replace(prefixRe, "").trim();
  }
  return s || "(no subject)";
}

/**
 * Groups individual IMAP message rows by normalized subject across inbox/sent/trash.
 * Preserves all member IDs in `sourceThreadIds`.
 */
export function groupThreadsBySubject(sourceThreads: Thread[]): Thread[] {
  const groups = new Map<string, Thread[]>();

  for (const t of sourceThreads) {
    const key = normalizeSubject(t.subject);
    const list = groups.get(key);
    if (list) list.push(t);
    else groups.set(key, [t]);
  }

  const merged: Thread[] = [];
  for (const items of groups.values()) {
    const sorted = [...items].sort(byLastMessageDesc);
    const latest = sorted[0];
    const sourceThreadIds = Array.from(
      new Set(sorted.flatMap((t) => t.sourceThreadIds ?? [t.id])),
    );

    const participantMap = new Map<string, Participant>();
    for (const t of sorted) {
      for (const p of t.participants) {
        if (!participantMap.has(p.email.toLowerCase())) {
          participantMap.set(p.email.toLowerCase(), p);
        }
      }
    }

    const nonTrash = sorted.filter((t) => !t.inTrash);
    const active = nonTrash.length > 0 ? nonTrash : sorted;

    merged.push({
      ...latest,
      participants: Array.from(participantMap.values()),
      unreadCount: active.reduce((sum, t) => sum + t.unreadCount, 0),
      hasAttachment: sorted.some((t) => t.hasAttachment),
      sourceThreadIds,
      isTrashed: nonTrash.length === 0 && sorted.some((t) => t.inTrash),
    });
  }

  return merged.sort(byLastMessageDesc);
}