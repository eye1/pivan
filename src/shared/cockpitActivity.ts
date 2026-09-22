import type {
  PiRpcDiffPayload,
  CockpitTurn,
  CockpitTurnFile,
  EditRecord,
  SessionActivity,
} from "./cockpitFacts";

const DIFF_EDIT_HISTORY_CAP = 1000;

export type SessionActivityBySession = Record<number, SessionActivity>;

export type SessionActivityEvent =
  | { type: "agent-busy"; now: number; note?: string | null }
  | { type: "file-editing"; path: string | null }
  | {
      type: "file-edited";
      filePaths: string[];
      now: number;
      diffPayload?: PiRpcDiffPayload;
      diffRecordId?: string;
    }
  | { type: "agent-idle"; now: number }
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
    cockpitSessionId: sessionId,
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

function editRecordFromDiffPayload(
  now: number,
  diffPayload?: PiRpcDiffPayload,
  diffRecordId?: string,
): EditRecord {
  return {
    ts: now,
    before: diffPayload?.before ?? "",
    after: diffPayload?.after ?? "",
    ...(diffRecordId ? { diffRecordId } : {}),
    ...(diffPayload?.source ? { source: diffPayload.source } : {}),
    ...(diffPayload?.toolCallId ? { toolCallId: diffPayload.toolCallId } : {}),
    ...(diffPayload?.toolName ? { toolName: diffPayload.toolName } : {}),
    ...(diffPayload?.hunks ? { hunks: diffPayload.hunks } : {}),
  };
}

function mergeEditRecord(previousEdits: EditRecord[], nextEdit: EditRecord): EditRecord[] {
  const last = previousEdits[previousEdits.length - 1];
  if (!last) return [...previousEdits, nextEdit];

  const canMergeByRecordId = Boolean(last.diffRecordId && nextEdit.diffRecordId);
  const isSameRecord = canMergeByRecordId && last.diffRecordId === nextEdit.diffRecordId;
  const canMergeByPayload = !last.diffRecordId && !nextEdit.diffRecordId;
  const isSamePayload =
    canMergeByPayload && last.before === nextEdit.before && last.after === nextEdit.after;

  if (!isSameRecord && !isSamePayload) return [...previousEdits, nextEdit];

  return [
    ...previousEdits.slice(0, -1),
    {
      ...last,
      ts: Math.max(last.ts, nextEdit.ts),
      diffRecordId: nextEdit.diffRecordId ?? last.diffRecordId,
      source: nextEdit.source ?? last.source,
      toolCallId: nextEdit.toolCallId ?? last.toolCallId,
      toolName: nextEdit.toolName ?? last.toolName,
      hunks: nextEdit.hunks ?? last.hunks,
    },
  ];
}

function appendEditToTurnFile(
  turnFile: CockpitTurnFile | undefined,
  path: string,
  now: number,
  diffPayload?: PiRpcDiffPayload,
  diffRecordId?: string,
): CockpitTurnFile {
  const previousEdits = turnFile?.edits ?? [];
  const edits =
    diffPayload || diffRecordId
      ? mergeEditRecord(previousEdits, editRecordFromDiffPayload(now, diffPayload, diffRecordId))
      : previousEdits;
  return {
    path,
    firstEditTs: turnFile?.firstEditTs ?? now,
    lastEditTs: now,
    edits: edits.slice(-DIFF_EDIT_HISTORY_CAP),
  };
}

function reduceSessionActivity(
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
              event.filePaths.length === 1 ? event.diffRecordId : undefined,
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
    case "task-activated":
      return {
        ...activity,
        editingNowPath: null,
      };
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
