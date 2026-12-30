import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { hideAnsweredMarks } from "../../../shared/piAnsweredMark";
import { hasAssistantLineBreak } from "../../../shared/piRpcActivityLog";
import type { PiSessionDeliveryEvent } from "../../../shared/piSessionDelivery";
import { isFinalizedAssistantEntry } from "./piRpcAssistantMessage";

interface EventTurn {
  start: number;
  end: number;
  key: string;
  events: PiSessionDeliveryEvent[];
  running: boolean;
  inlineReply: string | null;
  visibleIndexes: Set<number>;
}

const DELIVERY_HEADER = "[Pivan session delivery]\n";

function entryType(entry: PiRpcActivityEntry) {
  return entry.type === "compact" ? entry.originalType : entry.type;
}

function deliveryBoundary(entry: PiRpcActivityEntry) {
  if (entry.type === "status") {
    if (entry.delivery || entry.status.startsWith(DELIVERY_HEADER)) return entry;
  } else if (entry.type === "compact" && entry.originalType === "status") {
    if (entry.delivery || (entry.detail ?? entry.title).startsWith(DELIVERY_HEADER)) return entry;
  }
  return null;
}

function isAssistantText(entry: PiRpcActivityEntry) {
  return (
    (entry.type === "text" && hideAnsweredMarks(entry.delta).trim().length > 0) ||
    (entry.type === "compact" && entry.originalType === "text")
  );
}

function assistantMessageKey(entry: PiRpcActivityEntry) {
  if (entry.type !== "text" && entry.type !== "compact") return undefined;
  const id = entry.assistantMessage?.messageId ?? entry.hydrateRef?.messageId;
  if (id) return `id:${id}`;
  if (entry.hydrateRef?.lineNumber !== undefined) return `line:${entry.hydrateRef.lineNumber}`;
  return undefined;
}

function isQuestionnaireTool(entry: PiRpcActivityEntry) {
  return (
    (entry.type === "tool-use" && entry.name === "questionnaire") ||
    (entry.type === "compact" &&
      entry.originalType === "tool-use" &&
      entry.toolName === "questionnaire")
  );
}

export function planEventTurns(
  log: PiRpcActivityEntry[],
  interactionTextIndexes: ReadonlyMap<number, unknown>,
  isRunning: boolean,
) {
  const turns: EventTurn[] = [];
  const foldedIndexes = new Set<number>();
  let operatorReplyPending = false;
  let opening: Pick<EventTurn, "start" | "events"> | undefined;

  function finish(end: number, running: boolean, followedByOperator = false) {
    if (!opening) return;
    const { start, events } = opening;
    opening = undefined;
    let lastText: number | undefined;
    const visibleIndexes = new Set<number>();
    let hasInteraction = false;
    for (let i = start + 1; i < end; i += 1) {
      const entry = log[i];
      const kind = entryType(entry);
      if (isAssistantText(entry)) {
        lastText = i;
        if (
          (entry.type === "text" &&
            (!running || isFinalizedAssistantEntry(entry)) &&
            hasAssistantLineBreak(hideAnsweredMarks(entry.delta))) ||
          (entry.type === "compact" && entry.hasLineBreak)
        ) {
          visibleIndexes.add(i);
        }
      }
      if (interactionTextIndexes.has(i) || isQuestionnaireTool(entry)) {
        hasInteraction = true;
        visibleIndexes.add(i);
      }
      if (kind === "question" || kind === "status") visibleIndexes.add(i);
    }
    if (followedByOperator && lastText === undefined && !hasInteraction) return;

    let inlineReply: string | null = null;
    if (!running && lastText !== undefined) {
      const key = assistantMessageKey(log[lastText]);
      const replyIndexes = [lastText];
      if (key !== undefined) {
        for (let i = start + 1; i < lastText; i += 1) {
          if (isAssistantText(log[i]) && assistantMessageKey(log[i]) === key) replyIndexes.push(i);
        }
      }
      const entry = log[lastText];
      const text = entry.type === "text" ? hideAnsweredMarks(entry.delta).trim() : "";
      if (
        replyIndexes.length === 1 &&
        entry.type === "text" &&
        isFinalizedAssistantEntry(entry) &&
        !interactionTextIndexes.has(lastText) &&
        !hasAssistantLineBreak(text)
      ) {
        inlineReply = text;
      } else {
        replyIndexes.forEach((i) => visibleIndexes.add(i));
      }
    }
    for (let i = start; i < end; i += 1) {
      if (!visibleIndexes.has(i)) foldedIndexes.add(i);
    }
    turns.push({
      start,
      end,
      key: JSON.stringify(events.map(({ id }) => id)),
      events,
      running,
      inlineReply,
      visibleIndexes,
    });
  }

  for (const [index, entry] of log.entries()) {
    const type = entryType(entry);
    const boundary = deliveryBoundary(entry);
    if (type === "user-input" || type === "initial-prompt") {
      finish(index, false, true);
      operatorReplyPending = true;
    } else if (boundary) {
      const inputs = boundary.delivery?.inputs;
      const events = inputs?.filter((input) => input.kind === "event") ?? [];
      const onlyEvents = events.length > 0 && events.length === inputs?.length;
      finish(index, false, !onlyEvents);
      if (onlyEvents) {
        if (!operatorReplyPending && !boundary.debugOnly) opening = { start: index, events };
      } else {
        operatorReplyPending = true;
      }
    } else if (
      isQuestionnaireTool(entry) ||
      interactionTextIndexes.has(index) ||
      (entry.type === "text" && isAssistantText(entry) && isFinalizedAssistantEntry(entry)) ||
      (entry.type === "compact" && type === "text" && isFinalizedAssistantEntry(entry))
    ) {
      operatorReplyPending = false;
    }
  }
  finish(log.length, isRunning);
  return { turns, foldedIndexes };
}
