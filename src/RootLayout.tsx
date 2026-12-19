import { Box, CircularProgress, LinearProgress } from "@mui/material";
import { useHotkeys } from "@tanstack/react-hotkeys";
import { startTransition } from "react";
import {
  isRouteErrorResponse,
  Outlet,
  useNavigate,
  useNavigation,
  useRouteError,
} from "react-router";
import { AccountProvider } from "./nonview/core/AccountContext";
import { AuthProvider } from "./nonview/core/AuthContext";
import { DataProvider } from "./nonview/core/DataContext";
import { ComposeProvider } from "./view/moles/ComposeProvider";
import ProtectedRoute from "./view/moles/ProtectedRoute";
import { useMailSync } from "./nonview/query/useMailSync";

export const RouteFallback = () => (
  <Box
    sx={{
      display: "flex",
      justifyContent: "center",
      alignItems: "center",
      minHeight: "60vh",
    }}
  >
    <CircularProgress />
  </Box>
);

const HotKeys = (): null => {
  const navigate = useNavigate();
  const navigatePath = (path: string) => {
    startTransition(() => navigate(path));
  };

  useHotkeys([
    { hotkey: ["G", "L"], callback: () => navigatePath("/login") },
    { hotkey: ["G", "I"], callback: () => navigatePath("/") },
    { hotkey: ["G", "P"], callback: () => navigatePath("/profile") },
    { hotkey: "C", callback: () => navigatePath("/compose") },
  ]);

  return null;
};

const NavigationProgress = () => {
  const navigation = useNavigation();
  if (navigation.state === "idle") return null;

  return (
    <LinearProgress
      sx={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 2000 }}
    />
  );
};

const MailSyncBridge = (): null => {
  useMailSync();
  return null;
};

export function RootLayout() {
  return (
    <AuthProvider>
      <AccountProvider>
        <DataProvider>
          <ComposeProvider>
            <MailSyncBridge />
            <NavigationProgress />
            <Outlet />
            <HotKeys />
          </ComposeProvider>
        </DataProvider>
      </AccountProvider>
    </AuthProvider>
  );
}

export function ProtectedLayout() {
  return (
    <ProtectedRoute>
      <Outlet />
    </ProtectedRoute>
  );
}

export function RootErrorBoundary() {
  const error = useRouteError();
  if (isRouteErrorResponse(error)) {
    return (
      <Box sx={{ p: 4 }}>
        <h1>
          {error.status} {error.statusText}
        </h1>
      </Box>
    );
  }
  return (
    <Box sx={{ p: 4 }}>
      <h1>Something went wrong</h1>
    </Box>
  );
}
