import type React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { APIClient, APIError, defaultBaseURL } from "../api/client";
import { clearAccount } from "../cache/db";
import { mailKeys } from "../query/keys";
import { queryClient } from "../query/queryClient";
import {
  clearAllClients,
  clearClientForAccount,
  getActiveAccountId,
  getClientForAccount,
  registerUnauthorizedHandler,
  STORAGE_ACTIVE_ACCOUNT,
} from "../query/sessionBridge";
import { useAuth } from "./AuthContext";
import {
  type AccountSession,
  getAccount,
  getAccounts,
  getSession,
  getSessions,
  type LinkedAccount,
  type RegistrationData,
  removeAccountFromStorage,
  removeSession,
  saveAccount,
  saveSession,
  toLoginRequest,
  updateAccount as updateAccountStorage,
} from "./accountStorage";

interface AccountContextValue {
  accounts: LinkedAccount[];
  sessions: AccountSession[];
  activeAccount: LinkedAccount | null;
  activeSession: AccountSession | null; // null → activeAccount needs re-auth
  isAuthenticated: boolean;
  loading: boolean;
  apiClient: APIClient;

  addAccount: (data: RegistrationData) => Promise<LinkedAccount>;
  reauthenticate: (id: string, password: string) => Promise<void>;
  updateAccount: (
    id: string,
    updates: Partial<LinkedAccount>,
  ) => LinkedAccount | null;
  signOut: (id: string) => Promise<void>;
  switchAccount: (id: string) => void;
  removeAccount: (id: string) => Promise<void>;
  logoutAll: () => Promise<void>;
}

const UNAUTHED_CLIENT = new APIClient({
  baseURL: defaultBaseURL(),
  getToken: () => null,
  onUnauthorized: () => {},
});

const AccountContext = createContext<AccountContextValue | null>(null);

export const useAccount = (): AccountContextValue => {
  const ctx = useContext(AccountContext);
  if (!ctx) {
    throw new Error("useAccount must be used within an AccountProvider");
  }
  return ctx;
};

interface AccountProviderProps {
  children: React.ReactNode;
}

export const AccountProvider: React.FC<AccountProviderProps> = ({
  children,
}) => {
  const authContext = useAuth();

  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [sessions, setSessions] = useState<AccountSession[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) ?? null,
    [accounts, activeAccountId],
  );
  const activeSession = useMemo(
    () => sessions.find((s) => s.accountId === activeAccountId) ?? null,
    [sessions, activeAccountId],
  );
  const isAuthenticated = activeSession !== null;

  // Shares the exact same sessionStorage-backed client used by loaders & queries.
  // No refs needed, no stale tokens, 100% React Compiler safe.
  const apiClient = useMemo(
    () =>
      activeAccountId ? getClientForAccount(activeAccountId) : UNAUTHED_CLIENT,
    [activeAccountId],
  );

  // Track in-flight signOuts so a 401 from /logout doesn't re-enter signOut.
  const signingOutRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const loadedAccounts = getAccounts();
    const loadedSessions = getSessions();
    setAccounts(loadedAccounts);
    setSessions(loadedSessions);

    const id = getActiveAccountId();
    setActiveAccountId(id);
    setLoading(false);
  }, []);

  const switchAccount = useCallback((id: string): void => {
    sessionStorage.setItem(STORAGE_ACTIVE_ACCOUNT, id);
    setActiveAccountId(id);
  }, []);

  const addAccount = useCallback(
    async (data: RegistrationData): Promise<LinkedAccount> => {
      const id = data.email.toLowerCase();
      if (getAccounts().some((a) => a.id === id)) {
        throw new APIError(
          400,
          "duplicate_account",
          `${data.email} is already linked on this device.`,
        );
      }
      const resp = await authContext.register(data);
      const account: LinkedAccount = {
        id,
        email: data.email,
        name: data.name,
        emailServiceProvider: data.emailServiceProvider,
        imapHost: data.imapHost,
        imapPort: data.imapPort,
        imapSecure: data.imapSecure,
        smtpHost: data.smtpHost,
        smtpPort: data.smtpPort,
        smtpSecure: data.smtpSecure,
      };
      saveAccount(account);
      saveSession({
        accountId: id,
        token: resp.token,
        expiresAt: resp.expires_at,
      });
      // Write sessionStorage synchronously BEFORE navigating to "/"
      sessionStorage.setItem(STORAGE_ACTIVE_ACCOUNT, id);
      setAccounts(getAccounts());
      setSessions(getSessions());
      setActiveAccountId(id);
      return account;
    },
    [authContext],
  );

  const reauthenticate = useCallback(
    async (id: string, password: string): Promise<void> => {
      const account = getAccount(id);
      if (!account) {
        throw new APIError(
          400,
          "no_account",
          "No linked account found for that id.",
        );
      }
      const resp = await authContext.login(toLoginRequest(account, password));
      saveSession({
        accountId: id,
        token: resp.token,
        expiresAt: resp.expires_at,
      });
      // Write sessionStorage synchronously BEFORE navigating to "/"
      sessionStorage.setItem(STORAGE_ACTIVE_ACCOUNT, id);
      setSessions(getSessions());
      setActiveAccountId(id);
    },
    [authContext],
  );

  const updateAccount = useCallback(
    (id: string, updates: Partial<LinkedAccount>): LinkedAccount | null => {
      const updated = updateAccountStorage(id, updates);
      if (updated) setAccounts(getAccounts());
      return updated;
    },
    [],
  );

  const signOut = useCallback(
    async (id: string): Promise<void> => {
      if (signingOutRef.current.has(id)) return;
      signingOutRef.current.add(id);
      try {
        const session = getSession(id);
        await queryClient.cancelQueries({ queryKey: mailKeys.account(id) });
        if (session) {
          await authContext.logout(session).catch(() => {});
        }
        removeSession(id);
        setSessions(getSessions());
        queryClient.removeQueries({ queryKey: mailKeys.account(id) });
        clearClientForAccount(id);
        await clearAccount(id);
      } catch (err) {
        signingOutRef.current.delete(id);
        throw err;
      }
      signingOutRef.current.delete(id);
    },
    [authContext],
  );

  useEffect(() => {
    registerUnauthorizedHandler((id) => {
      void signOut(id);
    });
  }, [signOut]);

  const removeAccount = useCallback(
    async (id: string): Promise<void> => {
      const account = getAccount(id);
      if (!account) return;

      const session = getSession(id);
      await queryClient.cancelQueries({ queryKey: mailKeys.account(id) });
      if (session) {
        await authContext.logout(session).catch(() => {});
      }
      removeSession(id);
      removeAccountFromStorage(id);

      const remaining = getAccounts();
      setAccounts(remaining);
      setSessions(getSessions());

      if (activeAccountId === id) {
        if (remaining.length > 0) {
          switchAccount(remaining[0].id);
        } else {
          sessionStorage.removeItem(STORAGE_ACTIVE_ACCOUNT);
          setActiveAccountId(null);
        }
      }

      queryClient.removeQueries({ queryKey: mailKeys.account(id) });
      clearClientForAccount(id);
      await clearAccount(id);
    },
    [authContext, activeAccountId, switchAccount],
  );

  const logoutAll = useCallback(async (): Promise<void> => {
    const allSessions = getSessions();
    await queryClient.cancelQueries();
    await Promise.allSettled(allSessions.map((s) => authContext.logout(s)));
    allSessions.forEach((s) => {
      removeSession(s.accountId);
    });
    setSessions(getSessions());
    sessionStorage.removeItem(STORAGE_ACTIVE_ACCOUNT);
    setActiveAccountId(null);
    queryClient.clear();
    clearAllClients();
  }, [authContext]);

  const value: AccountContextValue = {
    accounts,
    sessions,
    activeAccount,
    activeSession,
    isAuthenticated,
    loading,
    apiClient,
    addAccount,
    reauthenticate,
    updateAccount,
    signOut,
    switchAccount,
    removeAccount,
    logoutAll,
  };

  return (
    <AccountContext.Provider value={value}>{children}</AccountContext.Provider>
  );
};

export default AccountContext;
