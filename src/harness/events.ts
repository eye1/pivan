import type { HarnessGuiEvent } from "../types";

export type HarnessEventRoute =
  | "skip"
  | "session-ended"
  | "file-editing"
  | "file-edited"
  | "auto-commit-error"
  | "live-task-event";

export function resolveHarnessEventRoute(
  event: HarnessGuiEvent,
  eventSessionId: number | null,
  liveTerminalSessionId: number | null,
): HarnessEventRoute {
  const hasSession = eventSessionId !== null && !isNaN(eventSessionId);

  if (event.eventType === "session-ended" && hasSession) return "session-ended";
  if (event.eventType === "file-editing" && hasSession) return "file-editing";
  if (event.eventType === "file-edited" && hasSession) return "file-edited";

  // task-activated is routed for any active session (cockpit always observes)
  if (event.eventType === "task-activated" && hasSession) return "live-task-event";

  // auto-commit-error is routed unconditionally — the user always needs to know
  if (event.eventType === "auto-commit-error") return "auto-commit-error";

  if (
    event.eventType === "checkpoint-created" ||
    event.eventType === "session-updated" ||
    event.eventType === "files-updated"
  ) {
    return "skip";
  }

  if (liveTerminalSessionId === null) return "skip";
  if (event.guiTerminalSessionId !== String(liveTerminalSessionId)) return "skip";

  return "skip";
}
