import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import type { KanbanTask, TaskStartClaim } from "../domain/runContract";
import type { KanbanStartSessionOverrides } from "../domain/startIntent";
import type { KanbanRunCapabilities } from "./runCapabilities";
import { closeAfterModelRefusal, StartModelError } from "./startSettings";

export async function applyResumeSelection(
  ports: Pick<KanbanRunCapabilities, "sessions" | "preferences" | "formatError">,
  sessionId: string,
  selection: KanbanStartSessionOverrides,
): Promise<string | undefined> {
  const { sessions, preferences, formatError } = ports;
  const { model, thinkingLevel } = selection;
  const label = model && preferences.modelLabel(model);
  if (model) {
    try {
      await sessions.setExplicitModel(sessionId, model);
    } catch (error) {
      const refusal = new StartModelError(formatError(error, `set requested model ${label}`));
      await closeAfterModelRefusal(ports, sessionId, refusal);
      throw refusal;
    }
  }
  if (thinkingLevel) {
    try {
      await sessions.setExplicitThinking(sessionId, thinkingLevel);
    } catch (error) {
      throw Object.assign(
        new Error(
          `Requested thinking level ${thinkingLevel} could not be confirmed; no task input was sent. Preserve the session for recovery.`,
        ),
        { cause: error },
      );
    }
  }
  return label ? `${label} (explicit Resume override)` : undefined;
}

export async function launchKanbanResume(
  ports: KanbanRunCapabilities,
  task: KanbanTask,
  sessionId: string,
  sessionPath: string,
  claim: TaskStartClaim | undefined,
  holdForModel: boolean,
) {
  try {
    return await ports.sessions.start(sessionId, undefined, {
      sessionPath,
      sessionContext: ports.codecs.shellContext(task),
      taskGuidanceRole: "task-worker",
      ...(holdForModel ? { holdForModel: true } : {}),
      ...(claim ? { taskStartClaim: claim } : {}),
    });
  } catch (error) {
    if (!(error instanceof PiRpcPreSpawnRejection) || error.sessionId !== sessionId) throw error;
    if (claim) await ports.admission.start(claim, "finish", "skipped").catch(() => undefined);
    try {
      const tracePath = `${task.path}/trace.md`;
      const trace = await ports.files.read(tracePath);
      await ports.files.write(
        tracePath,
        ports.codecs.traceCheckpoint(
          trace,
          ports.clock.timestamp(),
          `Resume rejected before spawn: ${error.message}`,
        ),
        trace,
      );
    } catch (persistenceError) {
      throw Object.assign(
        new Error(
          `${error.message}\n\n${ports.formatError(persistenceError, "record the Resume refusal in the task trace")}`,
        ),
        { cause: persistenceError },
      );
    }
    throw error;
  }
}
