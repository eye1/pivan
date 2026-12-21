import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import type { KanbanTask, TaskStartClaim } from "../domain/runContract";
import type { KanbanStartSessionOverrides } from "../domain/startIntent";
import type { KanbanRunCapabilities } from "./runCapabilities";

export async function applyResumeSelection(
  { sessions, preferences }: Pick<KanbanRunCapabilities, "sessions" | "preferences">,
  sessionId: string,
  selection: KanbanStartSessionOverrides,
): Promise<string | undefined> {
  const confirm = async (label: string, operation: () => Promise<void>) => {
    try {
      await operation();
    } catch (error) {
      throw Object.assign(
        new Error(
          `Requested ${label} could not be confirmed; no task input was sent. Preserve the session for recovery.`,
        ),
        { cause: error },
      );
    }
  };
  const { model, thinkingLevel } = selection;
  const label = model && preferences.modelLabel(model);
  if (model) await confirm(`model ${label}`, () => sessions.setExplicitModel(sessionId, model));
  if (thinkingLevel) {
    await confirm(`thinking level ${thinkingLevel}`, () =>
      sessions.setExplicitThinking(sessionId, thinkingLevel),
    );
  }
  return label ? `${label} (explicit Resume override)` : undefined;
}

export async function launchKanbanResume(
  ports: KanbanRunCapabilities,
  task: KanbanTask,
  sessionId: string,
  sessionPath: string,
  claim: TaskStartClaim | undefined,
) {
  try {
    return await ports.sessions.start(sessionId, undefined, {
      sessionPath,
      sessionContext: ports.codecs.shellContext(task),
      taskGuidanceRole: "task-worker",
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
