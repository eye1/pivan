export type PiSessionDisplayType =
  "epic" | "creator" | "task" | "reviewer" | "friction" | "duty" | "other";

export function isPiSessionDisplayType(value: unknown): value is PiSessionDisplayType {
  return (
    value === "epic" ||
    value === "creator" ||
    value === "task" ||
    value === "reviewer" ||
    value === "friction" ||
    value === "duty" ||
    value === "other"
  );
}

export function isEpicAssistantRole(role: PiSessionDisplayType | undefined): boolean {
  return role === "epic" || role === "duty";
}

export interface PiSessionSavedGrouping {
  workspaceRoot: string;
  epicId: string | null;
  displayType?: PiSessionDisplayType;
}

export function validatedResumeGrouping(
  grouping: PiSessionSavedGrouping | undefined,
  workspace: { root: string; epics: readonly { id: string }[] } | null,
): PiSessionSavedGrouping | undefined {
  if (!grouping || !workspace || grouping.workspaceRoot !== workspace.root) return undefined;
  const { epicId } = grouping;
  return epicId === null ||
    (/^E\d{4}$/.test(epicId) && workspace.epics.some((epic) => epic.id === epicId))
    ? grouping
    : undefined;
}

export interface PiSessionLaunchIdentity {
  role: PiSessionDisplayType;
  epicId?: string | null;
}

export interface PiSessionPathFact {
  sessionPath: string | null;
  savedSessionId?: string | null;
  forkedFromSessionFile?: string;
  linkedBriefPath?: string | null;
  openQuestions?: number;
}

export function sessionPathFact(data: unknown): PiSessionPathFact | undefined {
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
    ...("linkedBriefPath" in data
      ? {
          linkedBriefPath:
            sessionPath &&
            typeof data.linkedBriefPath === "string" &&
            data.linkedBriefPath.startsWith("/")
              ? data.linkedBriefPath
              : null,
          openQuestions:
            "openQuestions" in data && typeof data.openQuestions === "number"
              ? data.openQuestions
              : 0,
        }
      : {}),
  };
}
