import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import { formatTaskPiSessionLabel } from "../domain/sessionLabel";
import type { KanbanTask, TaskStartClaim } from "../domain/runContract";
import type { KanbanRunCapabilities } from "./runCapabilities";
import { applyStartSettings } from "./startSettings";

export async function launchKanbanReview(
  ports: KanbanRunCapabilities,
  { task, claim, request }: { task: KanbanTask; claim: TaskStartClaim; request: string },
) {
  const { admission, sessions, codecs, facts, clock } = ports;
  const verified = await admission.start(claim, "verify");
  if (verified.status !== "claimed" || verified.taskPath !== task.path)
    throw new Error(verified.message ?? "Requested review is no longer authorized.");
  const { selection } = verified;
  const suffix = clock.uniqueSuffix();
  const rpcSessionId = `reviewer-${task.id}-${suffix}`;
  const sessionPath = await sessions.buildPath(task.path, `review-${suffix}`, 1);
  const sessionName = `Review · ${formatTaskPiSessionLabel(task)}`;
  const prompt = await codecs.reviewerPrompt(task, request);
  facts.connecting(rpcSessionId);
  let cockpitSessionId: number;
  try {
    cockpitSessionId = await sessions.start(rpcSessionId, undefined, {
      sessionPath,
      sessionContext: codecs.shellContext(task),
      displayType: "reviewer",
      freshConversation: true,
      taskStartClaim: claim,
    });
  } catch (error) {
    if (error instanceof PiRpcPreSpawnRejection && error.sessionId === rpcSessionId)
      await admission.start(claim, "finish", "skipped").catch(() => undefined);
    throw error;
  }
  facts.registerReviewer({ rpcSessionId, cockpitSessionId, label: sessionName, task });
  await facts.activateTask(cockpitSessionId, task.path);
  await sessions.setSessionName(rpcSessionId, sessionName);
  const { overrideWarnings } = await applyStartSettings(
    ports,
    rpcSessionId,
    selection,
    Boolean(selection),
  );
  facts.initialPrompt({
    sessionId: rpcSessionId,
    text: prompt,
    source: "manual",
    taskPath: task.path,
    cockpitSessionId,
  });
  facts.running(rpcSessionId);
  await sessions.startInput(rpcSessionId, prompt);
  if (overrideWarnings.length > 0) facts.error(overrideWarnings.join(" "));
}
