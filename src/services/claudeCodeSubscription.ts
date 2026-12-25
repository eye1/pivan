import { invoke } from "./nativeTransport";
import type { ClaudeCodeSubscriptionSnapshot } from "../shared/claudeCodeSubscription";

export function getClaudeCodeSubscription(): Promise<ClaudeCodeSubscriptionSnapshot> {
  return invoke("get_claude_code_subscription");
}
export function saveClaudeCodeSubscription(
  enabled: boolean,
  webSearch: boolean,
  expectedRevision: number,
): Promise<ClaudeCodeSubscriptionSnapshot> {
  return invoke("save_claude_code_subscription", { enabled, webSearch, expectedRevision });
}
export function recheckClaudeCodeSubscription(): Promise<ClaudeCodeSubscriptionSnapshot> {
  return invoke("recheck_claude_code_subscription");
}
