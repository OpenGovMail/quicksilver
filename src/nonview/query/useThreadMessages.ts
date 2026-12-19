import { useQueries, type UseQueryResult } from "@tanstack/react-query";
import { type ThreadMessage, byTimestampAsc } from "./mailHelpers";
import { messageBodyQueryOptions } from "./mailQueries";

function combineThreadMessages(
  results: UseQueryResult<ThreadMessage, Error>[],
) {
  const messages = results
    .map((r) => r.data)
    .filter((m): m is ThreadMessage => Boolean(m))
    .sort(byTimestampAsc);

  return {
    messages,
    isInitialLoading: messages.length === 0 && results.some((r) => r.isPending),
    isFetching: results.some((r) => r.isFetching),
    error: results.find((r) => r.error)?.error ?? null,
  };
}

export function useThreadMessages(
  accountId: string | null,
  sourceThreadIds: string[],
) {
  return useQueries({
    queries: accountId
      ? sourceThreadIds.map((sid) => messageBodyQueryOptions(accountId, sid))
      : [],
    combine: combineThreadMessages,
  });
}
