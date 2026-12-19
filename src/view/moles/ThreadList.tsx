import ChevronLeftIcon from "@mui/icons-material/ChevronLeft";
import ChevronRightIcon from "@mui/icons-material/ChevronRight";
import RefreshIcon from "@mui/icons-material/Refresh";
import { Box, CircularProgress, IconButton, Typography } from "@mui/material";
import { useVirtualizer } from "@tanstack/react-virtual";
import { startTransition, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import type { Thread } from "../../nonview/query/mailHelpers";
import EmptyState from "../atoms/EmptyState";
import ThreadListSkeleton from "../atoms/ThreadListSkeleton";
import ThreadListItem from "./ThreadListItem";

const ESTIMATED_ROW_HEIGHT = 92;

interface ThreadListProps {
  threads: Thread[];
  loading?: boolean;
  emptyMessage?: string;
  selectedThreadId?: string | null;
  page?: number;
  total?: number;
  pageSize?: number;
  hasMore?: boolean;
  onNext?: () => void;
  onPrev?: () => void;
  onPrefetchNext?: () => void;
  pageLoading?: boolean;
  onRefresh?: () => void | Promise<void>;
  live?: boolean;
  onPrefetch?: (threadId: string) => void;
}

const ThreadList = ({
  threads,
  loading = false,
  emptyMessage = "No emails found",
  selectedThreadId = null,
  page = 0,
  total = 0,
  pageSize = 50,
  hasMore = undefined,
  onNext = undefined,
  onPrev = undefined,
  onPrefetchNext = undefined,
  pageLoading = false,
  onRefresh = undefined,
  live = undefined,
  onPrefetch = undefined,
}: ThreadListProps) => {
  const navigate = useNavigate();
  const parentRef = useRef<HTMLDivElement | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const handleRefresh = async () => {
    if (!onRefresh || refreshing) return;
    setRefreshing(true);
    try {
      await onRefresh();
    } catch (err) {
      setRefreshing(false);
      throw err;
    }
    setRefreshing(false);
  };

  // Predictive prefetch of the top 3 threads during idle time.
  useEffect(() => {
    if (!onPrefetch || !threads?.length) return;
    const ids = threads.slice(0, 3).map((t) => t.id);
    const ric =
      window.requestIdleCallback ||
      ((cb: IdleRequestCallback) =>
        window.setTimeout(
          () => cb({ didTimeout: false, timeRemaining: () => 0 }),
          200,
        ));
    const cic = window.cancelIdleCallback || window.clearTimeout;
    const handle = ric(() => {
      ids.forEach((id) => {
        void onPrefetch(id);
      });
    });
    return () => cic(handle);
  }, [threads, onPrefetch]);

  const rowVirtualizer = useVirtualizer({
    count: threads?.length || 0,
    getScrollElement: () => parentRef.current,
    getItemKey: (index) => threads?.[index]?.id ?? index,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 8,
    enabled: !loading && threads?.length > 0,
  });

  // Reset scroll to the top whenever the page changes.
  // biome-ignore lint/correctness/useExhaustiveDependencies: Only reset scroll when page changes.
  useEffect(() => {
    rowVirtualizer.scrollToOffset(0);
  }, [page]);

  if (loading) {
    return <ThreadListSkeleton />;
  }

  if (!threads || threads.length === 0) {
    return <EmptyState title={emptyMessage} />;
  }

  const handleThreadClick = (threadId: string) => {
    startTransition(() => navigate(`/thread/${encodeURIComponent(threadId)}`));
  };

  const items = rowVirtualizer.getVirtualItems();

  // Pager math: strictly reflects the Inbox server page window so grouped
  // Sent/Trash rows never inflate `end` past `total` (no more "1–63 of 50").
  const showPager =
    Boolean(onNext || onPrev) && (total > 0 || Boolean(hasMore));
  const showBar = showPager || Boolean(onRefresh) || live !== undefined;
  const start = total === 0 ? 0 : page * pageSize + 1;
  const end = total === 0 ? 0 : Math.min((page + 1) * pageSize, total);
  const canPrev = page > 0 && !pageLoading;
  const canNext = (hasMore ?? end < total) && !pageLoading;

  return (
    <Box
      sx={{
        height: "100%",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "transparent",
      }}
    >
      {showBar && (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "flex-end",
            gap: 1,
            px: 2,
            py: 0.5,
            borderBottom: 1,
            borderColor: "divider",
            minHeight: 44,
          }}
        >
          <Box
            sx={{ display: "flex", alignItems: "center", gap: 1, mr: "auto" }}
          >
            {onRefresh && (
              <IconButton
                size="small"
                aria-label="Refresh"
                title="Refresh (delta sync)"
                disabled={refreshing}
                onClick={handleRefresh}
              >
                {refreshing ? <CircularProgress size={18} /> : <RefreshIcon />}
              </IconButton>
            )}
            {live !== undefined && (
              <Box
                title={
                  live ? "Live — new mail arrives instantly" : "Reconnecting…"
                }
                sx={{ display: "flex", alignItems: "center", gap: 0.5 }}
              >
                <Box
                  sx={{
                    width: 8,
                    height: 8,
                    borderRadius: "50%",
                    backgroundColor: live ? "success.main" : "text.disabled",
                    boxShadow: live ? "0 0 0 3px rgba(46,125,50,0.15)" : "none",
                    transition: "background-color 0.2s",
                  }}
                />
                <Typography variant="caption" color="text.secondary">
                  {live ? "Live" : "Offline"}
                </Typography>
              </Box>
            )}
          </Box>
          {showPager && (
            <>
              {pageLoading && <CircularProgress size={16} sx={{ mr: 1 }} />}
              <Typography variant="body2" color="text.secondary">
                {start.toLocaleString()}–{end.toLocaleString()} of{" "}
                {total.toLocaleString()}
              </Typography>
              <IconButton
                size="small"
                aria-label="Newer messages"
                disabled={!canPrev}
                onClick={() => onPrev?.()}
              >
                <ChevronLeftIcon />
              </IconButton>
              <IconButton
                size="small"
                aria-label="Older messages"
                disabled={!canNext}
                onMouseEnter={() => canNext && onPrefetchNext?.()}
                onFocus={() => canNext && onPrefetchNext?.()}
                onClick={() => onNext?.()}
              >
                <ChevronRightIcon />
              </IconButton>
            </>
          )}
        </Box>
      )}

      <Box ref={parentRef} sx={{ flex: 1, overflowY: "auto" }}>
        <Box
          sx={{
            height: `${rowVirtualizer.getTotalSize()}px`,
            position: "relative",
            width: "100%",
          }}
        >
          {items.map((virtualRow) => {
            const thread = threads[virtualRow.index];
            if (!thread) return null;
            return (
              <div
                key={virtualRow.key}
                data-index={virtualRow.index}
                ref={rowVirtualizer.measureElement}
                style={{
                  position: "absolute",
                  top: 0,
                  left: 0,
                  width: "100%",
                  transform: `translateY(${virtualRow.start}px)`,
                }}
              >
                <ThreadListItem
                  thread={thread}
                  isSelected={thread.id === selectedThreadId}
                  onClick={handleThreadClick}
                  onPrefetch={onPrefetch}
                />
              </div>
            );
          })}
        </Box>
      </Box>
    </Box>
  );
};

export default ThreadList;
