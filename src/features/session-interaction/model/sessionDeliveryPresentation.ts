import type { PiSessionDeliveryEvent } from "../../../shared/piSessionDelivery";

const roleLabels: Record<PiSessionDeliveryEvent["role"], string> = {
  planning: "Planning",
  implementation: "Implementation",
  review: "Reviewer",
};

function eventTaskLabel({ task, taskId }: Pick<PiSessionDeliveryEvent, "task" | "taskId">) {
  return task ? taskId || "Task" : "Delegated creator";
}

function eventBadge({ endedWith }: Pick<PiSessionDeliveryEvent, "endedWith">) {
  return endedWith === "error" ? "Error" : endedWith === "stop" ? "Stop" : null;
}

export function presentEventTurn(events: PiSessionDeliveryEvent[]) {
  return {
    tasks: [...new Set(events.map(eventTaskLabel))].join(", "),
    badges: [...new Set(events.map(eventBadge).filter((badge) => badge !== null))],
  };
}

export function presentSessionDeliveryEvent(
  event: Pick<
    PiSessionDeliveryEvent,
    "task" | "taskId" | "role" | "lane" | "time" | "endedWith" | "reply"
  >,
) {
  const time = new Date(event.time);
  const badge = eventBadge(event);
  return {
    taskLabel: eventTaskLabel(event),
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
