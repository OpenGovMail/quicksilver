import { APIClient, defaultBaseURL } from "../api/client";
import { getSession } from "../core/accountStorage";

const STORAGE_ACTIVE_ACCOUNT = "quicksilver_active_account";
const clients = new Map<string, APIClient>();

let onUnauthorizedHandler: (accountId: string) => void = () => {};

export function registerUnauthorizedHandler(fn: (accountId: string) => void) {
  onUnauthorizedHandler = fn;
}

export function getActiveAccountId(): string | null {
  try {
    return localStorage.getItem(STORAGE_ACTIVE_ACCOUNT);
  } catch {
    return null;
  }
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
