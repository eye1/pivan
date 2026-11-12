/** Display classification only. Never a worker claim or execution permission. */
export type PiSessionDisplayType = "epic" | "creator" | "task" | "other";

export function isPiSessionDisplayType(value: unknown): value is PiSessionDisplayType {
  return value === "epic" || value === "creator" || value === "task" || value === "other";
}

/** Transient launch intent, independent of display names and task assignment. */
export interface PiSessionLaunchIdentity {
  role: PiSessionDisplayType;
  epicId?: string | null;
}
