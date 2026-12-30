import { hideAnsweredMarks } from "../../../shared/piAnsweredMark";
import type { PiSessionDeliveryEvent } from "../../../shared/piSessionDelivery";

const roleLabels: Record<PiSessionDeliveryEvent["role"], string> = {
  planning: "planner",
  implementation: "worker",
  review: "reviewer",
  friction: "friction session",
};

function eventTaskLabel({ task, taskId }: Pick<PiSessionDeliveryEvent, "task" | "taskId">) {
  return task ? taskId || "Task" : "Task creator";
}

function eventBadge({ endedWith }: Pick<PiSessionDeliveryEvent, "endedWith">) {
  return endedWith === "error" ? "Error" : endedWith === "stop" ? "Stop" : null;
}

export function presentEventTurn(events: PiSessionDeliveryEvent[]) {
  const firstTask = events[0]?.task;
  return {
    singleTask: firstTask && events.every(({ task }) => task === firstTask) ? firstTask : null,
    tasks: [...new Set(events.map(eventTaskLabel))].join(", "),
    badges: [...new Set(events.map(eventBadge).filter((badge) => badge !== null))],
  };
}

export function decisionPreview({ answers, text }: { answers?: string[]; text: string }) {
  const answer = answers?.[0]?.replace(/ \([\w.-]+\):/, ":");
  const line = answer ?? text.split("\n").find((candidate) => candidate.trim()) ?? "";
  return line.replace(/^[\s#>*-]+/, "").replace(/\*\*/g, "");
}

export function presentSessionDeliveryEvent(
  event: Pick<
    PiSessionDeliveryEvent,
    "task" | "taskId" | "role" | "lane" | "time" | "endedWith" | "reply"
  >,
) {
  const time = new Date(event.time);
  const badge = eventBadge(event);
  const reply = hideAnsweredMarks(event.reply);
  return {
    taskLabel: eventTaskLabel(event),
    role: roleLabels[event.role],
    lane: event.lane || null,
    ending: event.endedWith || "Unknown ending",
    badge,
    reply: reply.trim() ? reply : null,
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
