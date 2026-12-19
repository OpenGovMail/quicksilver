import { Alert, Box, CircularProgress, Snackbar } from "@mui/material";
import { useHotkeys } from "@tanstack/react-hotkeys";
import {
  lazy,
  startTransition,
  Suspense,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useNavigate, useParams } from "react-router";
import { useAccount } from "../../nonview/core/AccountContext";
import {
  buildReplyContext,
  type ReplyMode,
} from "../../nonview/core/replyContext";
import { plainTextToHtml } from "../../nonview/email/plainText";
import type { Thread, ThreadMessage } from "../../nonview/query/mailHelpers";
import { useMailboxData } from "../../nonview/query/useMailData";
import {
  useArchiveThread,
  useDeleteMessagePermanently,
  useDeleteThread,
  useMarkThreadRead,
  useRestoreMessage,
  useSendEmail,
} from "../../nonview/query/useMailMutations";
import { useThreadMessages } from "../../nonview/query/useThreadMessages";
import EmptyState from "../atoms/EmptyState";
import ReplyBar from "../moles/ReplyBar";
import ThreadHeader from "../moles/ThreadHeader";
import ThreadView from "../moles/ThreadView";

// Reply/forward reuses the compose interface, which pulls in react-email. Keep
// it out of the main bundle — only load it when the user opens a reply popup.
const ComposeDialog = lazy(() => import("../moles/ComposeDialog"));

function ThreadPage() {
  const { threadId } = useParams();
  const navigate = useNavigate();
  const { activeAccount } = useAccount();
  const {
    accountId,
    roles,
    getThread,
    downloadAttachment,
    fetchAttachment,
    loading,
  } = useMailboxData();

  const liveThread = threadId ? getThread(threadId) : undefined;

  // Hold on to the last live thread: when every message of a conversation is
  // moved to Trash the grouped thread disappears from the lists, but the page
  // must keep rendering so the trashed messages can be restored or purged.
  const [heldThread, setHeldThread] = useState<Thread | undefined>(liveThread);
  useEffect(() => {
    setHeldThread(undefined);
  }, [threadId]);
  useEffect(() => {
    if (liveThread) setHeldThread(liveThread);
  }, [liveThread]);

  const thread = liveThread ?? heldThread;

  const sourceIds = useMemo(
    () =>
      thread?.sourceThreadIds?.length
        ? thread.sourceThreadIds
        : threadId
          ? [threadId]
          : [],
    [thread, threadId],
  );

  // Server state: fetched in parallel from React Query + Dexie L2 cache.
  const {
    messages,
    isInitialLoading: messagesLoading,
    error: messagesErr,
  } = useThreadMessages(accountId || null, sourceIds);
  const messagesError = messagesErr?.message ?? null;

  // Mutations (TkDodo #29 concurrent optimistic updates).
  const markReadMutation = useMarkThreadRead(accountId);
  const deleteThreadMutation = useDeleteThread(accountId, roles.trash);
  const archiveThreadMutation = useArchiveThread(accountId, roles.archive);
  const restoreMessageMutation = useRestoreMessage(
    accountId,
    roles.trash,
    roles.inbox,
  );
  const deletePermanentMutation = useDeleteMessagePermanently(
    accountId,
    roles.trash,
  );
  const sendEmailMutation = useSendEmail(accountId);

  // Local overlay state (bridges sync gaps without mutating React Query's array).
  const [deletedMessages, setDeletedMessages] = useState<ThreadMessage[]>([]);
  const [localMessages, setLocalMessages] = useState<ThreadMessage[]>([]);
  const [archivedIds, setArchivedIds] = useState<Set<string>>(() => new Set());
  const [restoredIds, setRestoredIds] = useState<Set<string>>(() => new Set());
  const [purgedIds, setPurgedIds] = useState<Set<string>>(() => new Set());

  // Inline quick-reply draft, typed straight into the reply bar.
  const [draftText, setDraftText] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);

  // Reply/forward compose popup state.
  const [replyMode, setReplyMode] = useState<ReplyMode | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // After the user explicitly marks a message unread, don't let the auto
  // mark-as-read effect immediately flip it back while they stay on the
  // thread. Reset when they navigate to a different thread.
  const suppressAutoRead = useRef(false);
  useEffect(() => {
    suppressAutoRead.current = false;
    setDeletedMessages([]);
    setLocalMessages([]);
    setArchivedIds(new Set());
    setRestoredIds(new Set());
    setPurgedIds(new Set());
    setSendError(null);
    setActionError(null);
  }, [threadId]);

  // Fetched messages + local overlays, oldest-first.
  const displayMessages = useMemo(() => {
    const fetched = messages
      .filter(
        (m) => !archivedIds.has(m.sourceThreadId ?? "") && !purgedIds.has(m.id),
      )
      .map((m) => {
        if (restoredIds.has(m.id)) return { ...m, deleted: false };
        if (deletedMessages.some((d) => d.id === m.id)) {
          return { ...m, deleted: true };
        }
        return m;
      });

    const fetchedIds = new Set(fetched.map((m) => m.id));
    const fallbackDeleted = deletedMessages.filter(
      (m) => !fetchedIds.has(m.id) && !purgedIds.has(m.id),
    );

    return [...fetched, ...fallbackDeleted, ...localMessages].sort(
      (a, b) =>
        new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
    );
  }, [
    messages,
    deletedMessages,
    localMessages,
    archivedIds,
    restoredIds,
    purgedIds,
  ]);

  const replyCtx = useMemo(() => {
    if (!replyMode || !thread) return null;
    const ctx = buildReplyContext(
      replyMode,
      thread,
      displayMessages,
      activeAccount?.email,
    );
    if (replyMode === "reply" && draftText.trim()) {
      return { ...ctx, initial: { ...ctx.initial, body: draftText } };
    }
    return ctx;
  }, [replyMode, thread, displayMessages, activeAccount, draftText]);

  const appendLocalMessage = (content: string, contentHtml?: string) => {
    setLocalMessages((prev) => [
      ...prev,
      {
        id: `local-${Date.now()}`,
        content,
        contentHtml,
        sender: {
          id: "current",
          name: activeAccount?.name || "You",
          email: activeAccount?.email || "",
        },
        timestamp: new Date().toISOString(),
        isRead: true,
      },
    ]);
  };

  // Mark the thread as read once we know it exists (single effect, respects suppressAutoRead).
  useEffect(() => {
    if (!threadId || !thread || thread.unreadCount === 0) return;
    if (suppressAutoRead.current) return;
    markReadMutation.mutate(
      { threadId, read: true },
      { onError: (e) => console.warn("markAsRead failed", e) },
    );
  }, [threadId, thread?.unreadCount]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sends the inline draft as a plain-text reply without opening the compose popup.
  const handleQuickSend = async () => {
    if (!thread || !draftText.trim() || sendEmailMutation.isPending) return;
    const ctx = buildReplyContext(
      "reply",
      thread,
      displayMessages,
      activeAccount?.email,
    );
    const text = draftText.trim();
    const html = plainTextToHtml(text);
    setSendError(null);
    try {
      await sendEmailMutation.mutateAsync({
        to: ctx.initial.to ?? [],
        subject: ctx.initial.subject ?? "",
        body: ctx.quote ? `${text}\n\n${ctx.quote.text}` : text,
        bodyHtml: ctx.quote ? html + ctx.quote.html : html,
        inReplyTo: ctx.threadContext.inReplyTo,
        references: ctx.threadContext.references,
      });
      appendLocalMessage(text);
      setDraftText("");
      setToast("Message sent");
    } catch (e) {
      setSendError((e as Error)?.message || "Failed to send reply");
    }
  };

  // Per-message actions from the bubble's kebab / right-click menu.
  const handleMessageAction = async (
    action: string,
    message: ThreadMessage,
  ) => {
    const srcId = message.sourceThreadId;
    setActionError(null);
    try {
      switch (action) {
        case "reply":
          setReplyMode("reply");
          break;
        case "replyAll":
          setReplyMode("replyAll");
          break;
        case "forward":
          setReplyMode("forward");
          break;
        case "copy":
          await navigator.clipboard.writeText(message.content || "");
          setToast("Copied to clipboard");
          break;
        case "unread":
          if (!srcId) return;
          suppressAutoRead.current = true;
          await markReadMutation.mutateAsync({ threadId: srcId, read: false });
          setToast("Marked as unread");
          break;
        case "archive": {
          if (!srcId) return;
          await archiveThreadMutation.mutateAsync(srcId);
          setArchivedIds((prev) => new Set(prev).add(srcId));
          setToast("Message archived");
          const remaining = displayMessages.filter(
            (m) => m.sourceThreadId !== srcId,
          );
          if (remaining.length === 0) {
            navigate("/", { replace: true });
          }
          break;
        }
        case "delete": {
          if (!srcId) return;
          await deleteThreadMutation.mutateAsync(srcId);
          setRestoredIds((prev) => {
            const next = new Set(prev);
            next.delete(message.id);
            return next;
          });
          setDeletedMessages((prev) =>
            prev.some((m) => m.id === message.id)
              ? prev
              : [...prev, { ...message, deleted: true }],
          );
          setToast("Message moved to Trash");
          break;
        }
        case "restore": {
          await restoreMessageMutation.mutateAsync(message.id);
          setDeletedMessages((prev) => prev.filter((m) => m.id !== message.id));
          setRestoredIds((prev) => new Set(prev).add(message.id));
          setToast("Message restored to Inbox");
          break;
        }
        case "deletePermanent": {
          if (
            !window.confirm(
              "Permanently delete this message? This cannot be undone.",
            )
          ) {
            return;
          }
          await deletePermanentMutation.mutateAsync(message.id);
          setDeletedMessages((prev) => prev.filter((m) => m.id !== message.id));
          setPurgedIds((prev) => new Set(prev).add(message.id));
          setToast("Message permanently deleted");
          const remaining = displayMessages.filter((m) => m.id !== message.id);
          if (remaining.length === 0) {
            startTransition(() => navigate("/", { replace: true }));
          }
          break;
        }
      }
    } catch (e) {
      setActionError((e as Error)?.message || "Action failed");
    }
  };

  const isModalOpen = replyMode !== null;
  const isHotKeyEnabled = !isModalOpen && Boolean(thread);
  useHotkeys([
    {
      hotkey: "R",
      callback: () => setReplyMode("reply"),
      options: { enabled: isHotKeyEnabled },
    },
    {
      hotkey: "A",
      callback: () => setReplyMode("replyAll"),
      options: { enabled: isHotKeyEnabled },
    },
    {
      hotkey: "F",
      callback: () => setReplyMode("forward"),
      options: { enabled: isHotKeyEnabled },
    },
    {
      hotkey: "Escape",
      callback: () => startTransition(() => navigate("/")),
      options: { enabled: !isModalOpen },
    },
  ]);

  if (loading && !thread) {
    return (
      <Box
        sx={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          p: 3,
          height: "100%",
        }}
      >
        <CircularProgress />
      </Box>
    );
  }

  if (!thread) {
    return (
      <EmptyState
        title="Thread not found"
        description="The requested thread does not exist."
      />
    );
  }

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        overflow: "hidden",
      }}
    >
      <ThreadHeader thread={thread} />
      <Box sx={{ flex: 1, overflow: "auto" }}>
        {messagesError && (
          <Alert severity="error" sx={{ m: 2 }}>
            {messagesError}
          </Alert>
        )}
        {sendError && (
          <Alert
            severity="error"
            sx={{ m: 2 }}
            onClose={() => setSendError(null)}
          >
            {sendError}
          </Alert>
        )}
        {actionError && (
          <Alert
            severity="error"
            sx={{ m: 2 }}
            onClose={() => setActionError(null)}
          >
            {actionError}
          </Alert>
        )}
        <ThreadView
          thread={thread}
          messages={displayMessages}
          loading={messagesLoading}
          onDownloadAttachment={(sourceThreadId, attachmentId, filename) =>
            downloadAttachment(
              sourceThreadId || threadId || "",
              attachmentId,
              filename,
            )
          }
          onFetchAttachment={(sourceThreadId, attachmentId) =>
            fetchAttachment(sourceThreadId || threadId || "", attachmentId)
          }
          onMessageAction={handleMessageAction}
        />
      </Box>
      <ReplyBar
        canReplyAll={(thread.participants || []).length > 1}
        value={draftText}
        onChange={setDraftText}
        onSend={handleQuickSend}
        sending={sendEmailMutation.isPending}
        onCustomize={() => setReplyMode("reply")}
        onReplyAll={() => setReplyMode("replyAll")}
      />

      {replyCtx && (
        <Suspense fallback={null}>
          <ComposeDialog
            open
            onClose={() => setReplyMode(null)}
            onSent={(sent) => {
              setReplyMode(null);
              setToast("Message sent");
              setDraftText("");
              appendLocalMessage(sent.content || "", sent.contentHtml);
            }}
            initial={replyCtx.initial}
            threadContext={replyCtx.threadContext}
            quote={replyCtx.quote}
            title={replyCtx.title}
            sendLabel={replyCtx.sendLabel}
          />
        </Suspense>
      )}

      <Snackbar
        open={!!toast}
        autoHideDuration={4000}
        onClose={() => setToast(null)}
        anchorOrigin={{ vertical: "bottom", horizontal: "center" }}
        message={toast}
      />
    </Box>
  );
}

export default ThreadPage;
