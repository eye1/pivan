/** Native-owned app-wide choice; CLI presence is transient, never authentication. */
export interface ClaudeCodeSubscriptionSnapshot {
  enabled: boolean;
  revision: number;
  presence: "checking" | "present" | "missing" | "unknown";
  reason: string | null;
}
