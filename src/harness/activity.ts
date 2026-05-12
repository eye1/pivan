import type { BridgeDiffPayload, CockpitTurn, CockpitTurnFile, SessionActivity } from "../types";

const EDIT_HISTORY_CAP = 20;

export type SessionActivityBySession = Record<number, SessionActivity>;

export type SessionActivityEvent =
  | { type: "agent-busy"; now: number; note?: string | null }
  | { type: "file-editing"; path: string | null }
  | { type: "file-edited"; filePaths: string[]; now: number; diffPayload?: BridgeDiffPayload }
  | { type: "agent-idle"; now: number }
  | { type: "agent-awaiting-input" }
  | { type: "task-activated" }
  | { type: "session-ended" };

function createEmptySessionActivity(): SessionActivity {
  return {
    editingNowPath: null,
    currentTurnId: null,
    turns: [],
  };
}

function createTurn(sessionId: number, now: number, promptPreview: string | null): CockpitTurn {
  return {
    turnId: `turn-${sessionId}-${now}`,
    guiTerminalSessionId: sessionId,
    startedTs: now,
    endedTs: null,
    status: "in_progress",
    promptPreview,
    files: {},
  };
}

function ensureCurrentTurn(
  activity: SessionActivity,
  sessionId: number,
  now: number,
): SessionActivity {
  if (activity.currentTurnId) return activity;
  const fallbackTurn = createTurn(sessionId, now, null);
  return {
    ...activity,
    currentTurnId: fallbackTurn.turnId,
    turns: [fallbackTurn, ...activity.turns],
  };
}

function appendEditToTurnFile(
  turnFile: CockpitTurnFile | undefined,
  path: string,
  now: number,
  diffPayload?: BridgeDiffPayload,
): CockpitTurnFile {
  const nextEdit = diffPayload
    ? [{ ts: now, before: diffPayload.before, after: diffPayload.after }]
    : [];
  const previousEdits = turnFile?.edits ?? [];
  return {
    path,
    firstEditTs: turnFile?.firstEditTs ?? now,
    lastEditTs: now,
    edits: [...previousEdits, ...nextEdit].slice(-EDIT_HISTORY_CAP),
  };
}

export function reduceSessionActivity(
  activity: SessionActivity,
  sessionId: number,
  event: SessionActivityEvent,
): SessionActivity | null {
  switch (event.type) {
    case "agent-busy": {
      const nextTurn = createTurn(sessionId, event.now, event.note?.trim() ? event.note : null);
      return {
        editingNowPath: activity.editingNowPath,
        currentTurnId: nextTurn.turnId,
        turns: [nextTurn, ...activity.turns],
      };
    }
    case "file-editing":
      return {
        ...activity,
        editingNowPath: event.path,
      };
    case "file-edited": {
      const withTurn = ensureCurrentTurn(activity, sessionId, event.now);
      const turnId = withTurn.currentTurnId;
      if (!turnId) return withTurn;
      return {
        ...withTurn,
        editingNowPath: event.filePaths.includes(withTurn.editingNowPath ?? "")
          ? null
          : withTurn.editingNowPath,
        turns: withTurn.turns.map((turn) => {
          if (turn.turnId !== turnId) return turn;
          const nextFiles = { ...turn.files };
          for (const path of event.filePaths) {
            nextFiles[path] = appendEditToTurnFile(
              nextFiles[path],
              path,
              event.now,
              event.diffPayload && event.filePaths.length === 1 ? event.diffPayload : undefined,
            );
          }
          return { ...turn, files: nextFiles };
        }),
      };
    }
    case "agent-idle":
      return {
        ...activity,
        editingNowPath: null,
        currentTurnId: null,
        turns: activity.turns.map((turn: CockpitTurn) =>
          turn.turnId === activity.currentTurnId
            ? { ...turn, endedTs: event.now, status: "complete" }
            : turn,
        ),
      };
    case "agent-awaiting-input":
      // Status-only — no session-activity change. The harnessSlice reducer
      // sets the session status to "awaiting-input"; no turn/file state changes.
      return activity;
    case "task-activated":
      return createEmptySessionActivity();
    case "session-ended":
      return null;
  }
}

export function applySessionActivityEvent(
  current: SessionActivityBySession,
  sessionId: number,
  event: SessionActivityEvent,
): SessionActivityBySession {
  const previous = current[sessionId] ?? createEmptySessionActivity();
  const next = reduceSessionActivity(previous, sessionId, event);
  if (next === null) {
    if (!(sessionId in current)) return current;
    const updated = { ...current };
    delete updated[sessionId];
    return updated;
  }
  return {
    ...current,
    [sessionId]: next,
  };
}
