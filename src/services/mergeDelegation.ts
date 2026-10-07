import { invoke } from "@tauri-apps/api/core";
import type { KanbanMergeDelegation } from "../shared/kanban";

export type MergeControlInspection = {
  taskPath: string;
  requestId: string;
  headSha: string;
  repository: { owner: string; name: string; label: string | null };
  pullRequest: { number: number; url: string };
  baseBranch: string | null;
  generation: number;
  state: "not-granted" | KanbanMergeDelegation["state"];
  inFlight: boolean;
  message: string;
  control: KanbanMergeDelegation | null;
};

export function controlMergeDelegation(args: {
  taskPath: string;
  requestId: string;
  action: "inspect" | "grant" | "revoke";
  expectedHead: string;
  baseBranch: string;
  generation: string;
}): Promise<MergeControlInspection> {
  return invoke("remote_ci_merge_control", args);
}
