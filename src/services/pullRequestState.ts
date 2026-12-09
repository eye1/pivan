import { invoke } from "./nativeTransport";

export function queryPullRequestState(prRef: string, repoPath: string | null) {
  return invoke<{ state: string; prNumber: number; prUrl: string; checkedAt: string }>(
    "query_pull_request_state",
    { prRef, repoPath },
  );
}
