import { PiRpcPreSpawnRejection } from "../../../shared/piRpcStartup";
import { formatTaskPiSessionLabel } from "../domain/sessionLabel";
import {
  sideSessionDisplay,
  type KanbanRunCapabilities,
  type SideSessionInput,
} from "./runCapabilities";
import { applyStartSettings, closeAfterModelRefusal, StartModelError } from "./startSettings";

export async function launchKanbanSideSession(
  ports: KanbanRunCapabilities,
  input: SideSessionInput,
) {
  const { admission, sessions, codecs, facts, clock } = ports;
  const { task, claim, action } = input;
  const { displayType, label } = sideSessionDisplay[action];
  const verified = await admission.start(claim, "verify");
  if (verified.status !== "claimed" || verified.taskPath !== task.path)
    throw new Error(verified.message ?? `Requested ${action} is no longer authorized.`);
  const { selection } = verified;
  const suffix = clock.uniqueSuffix();
  const rpcSessionId = `${displayType}-${task.id}-${suffix}`;
  const sessionPath = await sessions.buildPath(task.path, `${action}-${suffix}`, 1);
  const sessionName = `${label} · ${formatTaskPiSessionLabel(task)}`;
  const prompt = await codecs.sideSessionPrompt(input);
  facts.connecting(rpcSessionId);
  let cockpitSessionId: number;
  try {
    cockpitSessionId = await sessions.start(rpcSessionId, undefined, {
      sessionPath,
      sessionContext: codecs.shellContext(task),
      displayType,
      freshConversation: true,
      taskStartClaim: claim,
      ...(selection?.model ? { holdForModel: true } : {}),
    });
  } catch (error) {
    if (error instanceof PiRpcPreSpawnRejection && error.sessionId === rpcSessionId)
      await admission.start(claim, "finish", "skipped").catch(() => undefined);
    throw error;
  }
  const register = async () => {
    facts.registerSideSession({
      rpcSessionId,
      cockpitSessionId,
      label: sessionName,
      task,
      displayType,
    });
    await facts.activateTask(cockpitSessionId, task.path);
  };
  const configure = () => applyStartSettings(ports, rpcSessionId, selection, Boolean(selection));
  let selected: Awaited<ReturnType<typeof configure>> | undefined;
  if (selection?.model) {
    try {
      await sessions.setSessionName(rpcSessionId, sessionName);
      selected = await configure();
    } catch (error) {
      if (error instanceof StartModelError) {
        await closeAfterModelRefusal(ports, rpcSessionId, error);
        facts.error(error.message);
      } else {
        await register();
      }
      throw error;
    }
  }
  await register();
  if (!selection?.model) await sessions.setSessionName(rpcSessionId, sessionName);
  const { overrideWarnings } = selected ?? (await configure());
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
