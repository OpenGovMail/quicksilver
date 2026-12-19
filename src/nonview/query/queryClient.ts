import { QueryCache, QueryClient } from "@tanstack/react-query";
import { APIError } from "../api/client";

function shouldRetry(failureCount: number, error: unknown): boolean {
  if (error instanceof APIError && [401, 403, 404].includes(error.status)) {
    return false;
  }
  return failureCount < 2;
}

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      // Optional: central telemetry / logging when background refetches fail
      if (query.state.data !== undefined) {
        console.warn(
          "[query] background refresh failed:",
          query.queryKey,
          error,
        );
      }
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 30_000, // Prevents immediate double-fetch after loader ensureQueryData
      gcTime: 10 * 60_000,
      retry: shouldRetry,
      retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 10_000),
      refetchOnReconnect: true,
    },
    mutations: {
      retry: false,
    },
  },
});
