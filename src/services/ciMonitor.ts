import { invoke } from "@tauri-apps/api/core";
import type { CiMonitorCheck, CiMonitorState } from "../types";

export type QueryPrCiStatusResponse = {
  state: Exclude<CiMonitorState, "unavailable">;
  summary: string;
  prNumber: number | null;
  prUrl: string | null;
  headRefName: string | null;
  checkedAt: string;
  failingChecks: CiMonitorCheck[];
  pendingChecks: CiMonitorCheck[];
};

export function queryPrCiStatus(prRef: string, repoPath?: string | null) {
  return invoke<QueryPrCiStatusResponse>("query_pr_ci_status", { prRef, repoPath });
}
