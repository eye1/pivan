export type PiSessionDisplayType = "epic" | "creator" | "task" | "other";

export function isPiSessionDisplayType(value: unknown): value is PiSessionDisplayType {
  return value === "epic" || value === "creator" || value === "task" || value === "other";
}

export interface PiSessionLaunchIdentity {
  role: PiSessionDisplayType;
  epicId?: string | null;
}
