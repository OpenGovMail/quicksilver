import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
import { useAccount } from "../core/AccountContext";
import { type FolderRole, mailKeys } from "./keys";
import { resolveRoles } from "./mailHelpers";
import {
  getSSEConnected,
  mailboxesQueryOptions,
  setSSEConnected,
  subscribeSSEConnected,
} from "./mailQueries";

export function useMailSync() {
  const queryClient = useQueryClient();
  const { activeAccount, isAuthenticated, apiClient } = useAccount();

  useEffect(() => {
    if (!isAuthenticated || !activeAccount) {
      setSSEConnected(false);
      return;
    }

    const accountId = activeAccount.id;
    const timers = new Map<string, number>();

    const scheduleInvalidate = (role: FolderRole | "all") => {
      if (timers.has(role)) return;
      const timerId = window.setTimeout(() => {
        timers.delete(role);
        const queryKey =
          role === "all"
            ? mailKeys.folders(accountId)
            : mailKeys.folderPage(accountId, role, 0);
        void queryClient.invalidateQueries({ queryKey });
      }, 250);
      timers.set(role, timerId);
    };

    const es = new EventSource(apiClient.sseURL("/api/v1/events"));

    es.onopen = () => {
      setSSEConnected(true);
      scheduleInvalidate("all");
    };

    es.onerror = () => {
      setSSEConnected(false);
    };

    es.addEventListener("changed", (e: MessageEvent) => {
      try {
        const payload = JSON.parse(e.data) as { mailbox?: string };
        const mbs =
          queryClient.getQueryData(mailboxesQueryOptions(accountId).queryKey) ??
          [];
        const roles = resolveRoles(mbs);
        const matched = (Object.entries(roles) as [FolderRole, string][]).find(
          ([, name]) => name === payload.mailbox,
        )?.[0];
        scheduleInvalidate(matched ?? "inbox");
      } catch {
        scheduleInvalidate("inbox");
      }
    });

    return () => {
      es.close();
      setSSEConnected(false);
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [isAuthenticated, activeAccount, apiClient, queryClient]);
}

export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(
    subscribeSSEConnected,
    getSSEConnected,
    () => false,
  );
}
