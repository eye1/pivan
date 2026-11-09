/** Transient launch intent, independent of display names and task assignment. */
export interface PiSessionLaunchIdentity {
  role: "epic" | "creator" | "task" | "other";
  epicId?: string | null;
}
