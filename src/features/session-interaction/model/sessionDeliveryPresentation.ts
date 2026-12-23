import type { PiSessionDeliveryEvent } from "../../../shared/piSessionDelivery";

const roleLabels: Record<PiSessionDeliveryEvent["role"], string> = {
  planning: "Planning",
  implementation: "Implementation",
  review: "Reviewer",
};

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
    role: roleLabels[event.role],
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
