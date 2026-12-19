import { noop, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { useAccount } from "../core/AccountContext";
import type { Thread } from "./mailHelpers";
import { messageBodyQueryOptions } from "./mailQueries";

let threadChunkPreloaded = false;

export function usePrefetchThread() {
  const queryClient = useQueryClient();
  const { activeAccount } = useAccount();

  return useCallback(
    (threadId: string, thread?: Thread) => {
      if (!activeAccount) return;

      if (!threadChunkPreloaded) {
        threadChunkPreloaded = true;
        void import("../../view/pages/ThreadPage");
      }

      const ids = thread?.sourceThreadIds?.length
        ? thread.sourceThreadIds
        : [threadId];

      for (const sid of ids) {
        void queryClient
          .query(messageBodyQueryOptions(activeAccount.id, sid))
          .catch(noop);
      }
    },
    [queryClient, activeAccount],
  );
}
