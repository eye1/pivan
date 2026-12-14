export type PiSessionDisplayType = "epic" | "creator" | "task" | "other";

export function isPiSessionDisplayType(value: unknown): value is PiSessionDisplayType {
  return value === "epic" || value === "creator" || value === "task" || value === "other";
}

export interface PiSessionLaunchIdentity {
  role: PiSessionDisplayType;
  epicId?: string | null;
}

export function sessionPathFact(data: unknown) {
  if (!data || typeof data !== "object" || !("sessionFile" in data)) return undefined;
  const sessionPath =
    typeof data.sessionFile === "string" && data.sessionFile.trim() ? data.sessionFile : null;
  return {
    sessionPath,
    ...("sessionId" in data && typeof data.sessionId === "string" && data.sessionId.trim()
      ? { savedSessionId: data.sessionId }
      : {}),
    ...(sessionPath &&
    "forkedFromSessionFile" in data &&
    typeof data.forkedFromSessionFile === "string" &&
    data.forkedFromSessionFile.startsWith("/")
      ? { forkedFromSessionFile: data.forkedFromSessionFile }
      : {}),
  };
}
