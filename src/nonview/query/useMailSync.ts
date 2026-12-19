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
import { getClientForAccount, hasValidSession } from "./sessionBridge";

export function useMailSync() {
  const queryClient = useQueryClient();
  const { activeAccount, activeSession, isAuthenticated } = useAccount();

  const accountId = activeAccount?.id ?? null;
  const token = activeSession?.token ?? null;

  useEffect(() => {
    if (
      !isAuthenticated ||
      !accountId ||
      !token ||
      !hasValidSession(accountId)
    ) {
      setSSEConnected(false);
      return;
    }

    const client = getClientForAccount(accountId);
    const sseUrl = client.sseURL("/api/v1/events");

    if (import.meta.env.DEV && !sseUrl.includes("?")) {
      console.warn(
        "[useMailSync] sseURL has no query params (missing ?token=...):",
        sseUrl,
      );
    }

    const timers = new Map<string, number>();
    let hasConnectedOnce = false;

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

    const es = new EventSource(sseUrl);

    es.onopen = () => {
      setSSEConnected(true);
      // Only catch up on reconnect — initial load is already synced by mailLoader.
      if (hasConnectedOnce) {
        scheduleInvalidate("all");
      }
      hasConnectedOnce = true;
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
      timers.forEach((id) => {
        window.clearTimeout(id);
      });
      timers.clear();
    };
  }, [isAuthenticated, accountId, token, queryClient]);
}

export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(
    subscribeSSEConnected,
    getSSEConnected,
    () => false,
  );
}
