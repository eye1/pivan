export interface ClaudeCodeSubscriptionSnapshot {
  enabled: boolean;
  webSearch: boolean;
  revision: number;
  presence: "checking" | "present" | "missing" | "unknown";
  reason: string | null;
}
