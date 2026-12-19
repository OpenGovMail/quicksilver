import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import { useAccount } from "../core/AccountContext";
import { type FolderRole, mailKeys } from "./keys";
import { setSSEConnected } from "./mailQueries";

export function useMailSync(inboxName?: string): {
  realtimeConnected: boolean;
} {
  const queryClient = useQueryClient();
  const { activeAccount, isAuthenticated, apiClient } = useAccount();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!isAuthenticated || !activeAccount || !inboxName) {
      setConnected(false);
      setSSEConnected(false);
      return;
    }

    const accountId = activeAccount.id;
    const timers = new Map<string, number>();

    const scheduleInvalidate = (role: FolderRole | "all") => {
      if (timers.has(role)) return;
      const id = window.setTimeout(() => {
        timers.delete(role);
        const queryKey =
          role === "all"
            ? mailKeys.folders(accountId)
            : mailKeys.folderPage(accountId, role, 0);
        void queryClient.invalidateQueries({ queryKey });
      }, 250); // Coalesce bursts of IMAP IDLE events
      timers.set(role, id);
    };

    const es = new EventSource(apiClient.sseURL("/api/v1/events"));

    es.onopen = () => {
      setConnected(true);
      setSSEConnected(true);
      // Catch anything missed while disconnected!
      scheduleInvalidate("all");
    };

    es.onerror = () => {
      setConnected(false);
      setSSEConnected(false);
    };

    es.addEventListener("changed", (e: MessageEvent) => {
      // Map server mailbox name -> role using your existing role resolver
      scheduleInvalidate("inbox");
    });

    return () => {
      es.close();
      setConnected(false);
      setSSEConnected(false);
      timers.forEach((id) => {
        window.clearTimeout(id);
      });
    };
  }, [isAuthenticated, activeAccount, apiClient, inboxName, queryClient]);

  return { realtimeConnected: connected };
}


export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(
    subscribeSSEConnected,
    getSSEConnected,
    () => false,
  );
}