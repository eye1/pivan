export interface ClaudeCodeSubscriptionSnapshot {
  enabled: boolean;
  revision: number;
  presence: "checking" | "present" | "missing" | "unknown";
  reason: string | null;
}
