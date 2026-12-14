import { createBrowserRouter, replace, type RouteObject } from "react-router";
import {
  ProtectedLayout,
  RootErrorBoundary,
  RootLayout,
  RouteFallback,
} from "./RootLayout";

const LEGACY_MAILBOX_ALIASES = [
  "inbox",
  "sent",
  "drafts",
  "trash",
  "conversations",
] as const;

const routes: RouteObject[] = [
  {
    Component: RootLayout,
    ErrorBoundary: RootErrorBoundary,
    HydrateFallback: RouteFallback,
    children: [
      // Public Routes (lazy-loaded per route)
      {
        path: "login",
        lazy: {
          Component: async () =>
            (await import("./view/pages/LoginPage")).default,
        },
      },
      {
        path: "register",
        lazy: {
          Component: async () =>
            (await import("./view/pages/RegisterPage")).default,
        },
      },
      {
        path: "forgot-password",
        lazy: {
          Component: async () =>
            (await import("./view/pages/ForgotPasswordPage")).default,
        },
      },

      // Protected Routes (guarded once by ProtectedLayout)
      {
        Component: ProtectedLayout,
        children: [
          {
            path: "/",
            lazy: {
              Component: async () =>
                (await import("./view/pages/MailPage")).default,
            },
            children: [
              {
                path: "thread/:threadId",
                lazy: {
                  Component: async () =>
                    (await import("./view/pages/ThreadPage")).default,
                },
              },
            ],
          },
          ...LEGACY_MAILBOX_ALIASES.map((path) => ({
            path,
            loader: () => replace("/"),
          })),
          {
            path: "compose",
            lazy: {
              // Keeps react-email (templates + renderer) out of the initial bundle
              Component: async () =>
                (await import("./view/pages/ComposePage")).default,
            },
          },
          {
            path: "profile",
            lazy: {
              Component: async () =>
                (await import("./view/pages/ProfilePage")).default,
            },
          },
        ],
      },

      // 404 Not Found - catch all
      {
        path: "*",
        lazy: {
          Component: async () =>
            (await import("./view/pages/NotFoundPage")).default,
        },
      },
    ],
  },
];

export const router = createBrowserRouter(routes, {
  basename: "/quicksilver",
});
