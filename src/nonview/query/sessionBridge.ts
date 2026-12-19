import { APIClient, defaultBaseURL } from "../api/client";
import { getAccounts, getSession } from "../core/accountStorage";

export const STORAGE_ACTIVE_ACCOUNT = "quicksilver_active_account";
const clients = new Map<string, APIClient>();

let onUnauthorizedHandler: (accountId: string) => void = () => {};

export function registerUnauthorizedHandler(fn: (accountId: string) => void) {
  onUnauthorizedHandler = fn;
}

export function getActiveAccountId(): string | null {
  try {
    const accounts = getAccounts();
    const urlAccountId = new URLSearchParams(window.location.search).get(
      "account",
    );
    if (urlAccountId && accounts.some((a) => a.id === urlAccountId)) {
      sessionStorage.setItem(STORAGE_ACTIVE_ACCOUNT, urlAccountId);
      return urlAccountId;
    }

    const stored = sessionStorage.getItem(STORAGE_ACTIVE_ACCOUNT);
    if (stored && accounts.some((a) => a.id === stored)) {
      return stored;
    }

    if (accounts.length === 1) {
      sessionStorage.setItem(STORAGE_ACTIVE_ACCOUNT, accounts[0].id);
      return accounts[0].id;
    }

    return null;
  } catch {
    return null;
  }
}

export function hasValidSession(accountId: string | null): accountId is string {
  if (!accountId) return false;
  const session = getSession(accountId);
  if (!session?.token) return false;
  if (session.expiresAt) {
    const expiresMs = new Date(session.expiresAt).getTime();
    if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
      return false;
    }
  }
  return true;
}

export function getAuthenticatedAccountId(): string | null {
  const accountId = getActiveAccountId();
  return hasValidSession(accountId) ? accountId : null;
}

export function getClientForAccount(accountId: string): APIClient {
  let client = clients.get(accountId);
  if (!client) {
    client = new APIClient({
      baseURL: defaultBaseURL(),
      getToken: () => getSession(accountId)?.token ?? null,
      onUnauthorized: () => onUnauthorizedHandler(accountId),
    });
    clients.set(accountId, client);
  }
  return client;
}

export function clearClientForAccount(accountId: string) {
  clients.delete(accountId);
}

export function clearAllClients() {
  clients.clear();
}
