import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import type { KanbanTask, TaskStartClaim } from "../domain/runContract";
import type { KanbanRunCapabilities } from "./runCapabilities";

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
