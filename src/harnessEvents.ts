import type { BridgeDiffPayload, EditRecord, HarnessGuiEvent, TouchedFile } from "./types";

export type SessionActivity = Record<
  number,
  { editingNowPath: string | null; touchedFiles: TouchedFile[] }
>;

export type HarnessEventRoute =
  | "skip"
  | "session-ended"
  | "file-editing"
  | "file-edited"
  | "live-task-event";

export function resolveHarnessEventRoute(
  event: HarnessGuiEvent,
  eventSessionId: number | null,
  liveTerminalSessionId: number | null,
  followHarness: boolean,
): HarnessEventRoute {
  if (!followHarness) return "skip";

  const hasSession = eventSessionId !== null && !isNaN(eventSessionId);

  if (event.eventType === "session-ended" && hasSession) return "session-ended";
  if (event.eventType === "file-editing" && hasSession) return "file-editing";
  if (event.eventType === "file-edited" && hasSession) return "file-edited";

  // task-activated is routed for any active session — the agent announcing a task
  // lock may come from a non-live session; the handler auto-promotes that session
  // to live so subsequent events flow correctly.
  if (event.eventType === "task-activated" && hasSession) return "live-task-event";

  if (liveTerminalSessionId === null) return "skip";
  if (event.guiTerminalSessionId !== String(liveTerminalSessionId)) return "skip";

  return "live-task-event";
}

export function applyFileEditingActivity(
  current: SessionActivity,
  sessionId: number,
  primaryPath: string | null,
): SessionActivity {
  return {
    ...current,
    [sessionId]: {
      editingNowPath: primaryPath,
      touchedFiles: current[sessionId]?.touchedFiles ?? [],
    },
  };
}

export function applyFileEditedActivity(
  current: SessionActivity,
  sessionId: number,
  filePaths: string[],
  now: number,
  diffPayload?: BridgeDiffPayload,
): SessionActivity {
  const prev = current[sessionId] ?? { editingNowPath: null, touchedFiles: [] };
  const nextEditing = filePaths.includes(prev.editingNowPath ?? "") ? null : prev.editingNowPath;

  const incoming: TouchedFile[] = filePaths.map((p) => {
    const existing = prev.touchedFiles.find((f) => f.path === p);
    const prevEdits: EditRecord[] = existing?.edits ?? [];
    // Only the single-path case carries a diffPayload
    const newEdit: EditRecord[] =
      diffPayload && filePaths.length === 1 ? [{ ts: now, before: diffPayload.before, after: diffPayload.after }] : [];
    const edits = [...prevEdits, ...newEdit].slice(-20);
    return { path: p, ts: now, edits };
  });

  const merged = [
    ...incoming,
    ...prev.touchedFiles.filter((f) => !filePaths.includes(f.path)),
  ].slice(0, 50);

  return { ...current, [sessionId]: { editingNowPath: nextEditing, touchedFiles: merged } };
}
