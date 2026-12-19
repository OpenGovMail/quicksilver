import { Box } from "@mui/material";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useRef } from "react";
import type { Thread } from "../../nonview/query/mailHelpers";
import ThreadListItem from "./ThreadListItem";

const ESTIMATED_ROW_HEIGHT = 92;

interface ThreadListVirtualizedProps {
  threads: Thread[];
  page: number;
  selectedThreadId: string | null;
  onThreadClick: (threadId: string) => void;
  onPrefetch?: (threadId: string) => void;
}

const ThreadListVirtualized = ({
  threads,
  page,
  selectedThreadId,
  onThreadClick,
  onPrefetch,
}: ThreadListVirtualizedProps) => {
  "use no memo";

  const parentRef = useRef<HTMLDivElement | null>(null);
  const prevPageRef = useRef(page);

  // eslint-disable-next-line react-hooks/incompatible-library -- Isolated in this component with "use no memo".
  const rowVirtualizer = useVirtualizer({
    count: threads.length,
    getScrollElement: () => parentRef.current,
    getItemKey: (index) => threads[index]?.id ?? index,
    estimateSize: () => ESTIMATED_ROW_HEIGHT,
    overscan: 8,
  });

  // Reset scroll to the top whenever the page changes.
  useEffect(() => {
    if (prevPageRef.current === page) return;
    prevPageRef.current = page;
    rowVirtualizer.scrollToOffset(0);
  }, [page, rowVirtualizer]);

  const items = rowVirtualizer.getVirtualItems();

  return (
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
                onClick={onThreadClick}
                onPrefetch={onPrefetch}
              />
            </div>
          );
        })}
      </Box>
    </Box>
  );
};

export default ThreadListVirtualized;
