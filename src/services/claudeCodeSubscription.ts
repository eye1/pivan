import { invoke } from "@tauri-apps/api/core";
import type { ClaudeCodeSubscriptionSnapshot } from "../shared/claudeCodeSubscription";

export function getClaudeCodeSubscription(): Promise<ClaudeCodeSubscriptionSnapshot> {
  return invoke("get_claude_code_subscription");
}
export function saveClaudeCodeSubscription(
  enabled: boolean,
  expectedRevision: number,
): Promise<ClaudeCodeSubscriptionSnapshot> {
  return invoke("save_claude_code_subscription", { enabled, expectedRevision });
}
export function recheckClaudeCodeSubscription(): Promise<ClaudeCodeSubscriptionSnapshot> {
  return invoke("recheck_claude_code_subscription");
}
