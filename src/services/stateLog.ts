import { invoke } from "@tauri-apps/api/core";

export type AppendStateLogLineInput = {
  workspaceRoot: string;
  line: string;
  force: boolean;
};

export function appendStateLogLine(input: AppendStateLogLineInput): Promise<void> {
  return invoke("append_state_log_line", input);
}
