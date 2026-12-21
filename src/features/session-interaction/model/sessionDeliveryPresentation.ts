import { isCanonicalTaskDirectory } from "../../../lib/taskIdentity";
import type { PiSessionDeliveryEvent } from "../../../shared/piSessionDelivery";

function checklistHref(task: string) {
  const [root, epic, directory, ...rest] = task.split("/");
  if (
    root === "epics" &&
    /^E\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(epic ?? "") &&
    directory &&
    isCanonicalTaskDirectory(directory) &&
    rest.length === 0
  ) {
    return `${task}/checklist.md`;
  }
  return undefined;
}

export function presentSessionDeliveryEvent(
  event: Pick<
    PiSessionDeliveryEvent,
    "task" | "taskId" | "role" | "lane" | "time" | "endedWith" | "reply"
  >,
) {
  const time = new Date(event.time);
  const badge = event.endedWith === "error" ? "Error" : event.endedWith === "stop" ? "Stop" : null;
  return {
    taskLabel: event.task ? event.taskId || "Task" : "Delegated creator",
    checklistHref: checklistHref(event.task),
    role: event.role === "planning" ? "Planning" : "Implementation",
    lane: event.lane || "No lane",
    ending: event.endedWith || "Unknown ending",
    badge,
    reply: event.reply.trim() ? event.reply : null,
    emptyReply:
      badge === "Error"
        ? "No reply: the turn ended with an error"
        : badge === "Stop"
          ? "No reply: the turn was stopped"
          : "No reply",
    localTime: Number.isFinite(time.getTime())
      ? time.toLocaleTimeString(undefined, {
          hour: "numeric",
          minute: "2-digit",
          second: "2-digit",
        })
      : null,
  };
}
