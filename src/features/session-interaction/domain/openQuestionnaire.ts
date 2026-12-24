import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { trimAndCompactActivity } from "../../../shared/piRpcActivityLog";
import {
  QUESTIONNAIRE_ANSWERS_PREFIX,
  matchesQuestionnaireAnswers,
  parseInteractionMessageParts,
  parseQuestionnairePayload,
  questionnaireAnswerRows,
  type InteractionMessagePart,
  type QuestionnairePayload,
} from "./questionnaire";

interface InteractionLocation {
  index: number;
  partIndex: number;
  key: string;
}

type OpenQuestionnaire = InteractionLocation & { payload: QuestionnairePayload };
type OpenQuickReplies = InteractionLocation & { labels: string[] };

type AnswerSource = "operator" | "coordinator";

export function interactionProtocolKey(
  entry: Extract<PiRpcActivityEntry, { type: "text" }>,
  index: number,
  partIndex: number,
): string {
  return `protocol:${entry.traceId ?? `${index}:${entry.ts}`}:part:${partIndex}`;
}

function deliveryDecisions(entry: PiRpcActivityEntry) {
  if (entry.type !== "status" && !(entry.type === "compact" && entry.originalType === "status"))
    return [];
  if (entry.delivery) {
    return entry.delivery.inputs.flatMap((input) =>
      input.kind === "message" && input.decision
        ? [{ text: input.text, questionnaire: Boolean(input.answers?.length) }]
        : [],
    );
  }
  const status = entry.type === "status" ? entry.status : entry.detail;
  if (!status?.startsWith("[Pivan session delivery]\n")) return [];
  return Array.from(
    status.matchAll(
      /\n(Operator decision via coordinator|Decision from duty session) [^\n]+:\n(\{[^\n]+\})/g,
    ),
  ).flatMap(([, source, raw]) => {
    try {
      const message = JSON.parse(raw) as { text?: unknown };
      return typeof message?.text === "string"
        ? [{ text: message.text, questionnaire: source === "Operator decision via coordinator" }]
        : [];
    } catch {
      return [];
    }
  });
}

function matchTranscriptAnswer(
  pending: Iterable<OpenQuestionnaire>,
  text: string,
  source: AnswerSource,
): string | undefined {
  const ordinary = text.startsWith(QUESTIONNAIRE_ANSWERS_PREFIX);
  if (!ordinary && source === "coordinator") return;
  const rows = questionnaireAnswerRows(text);
  let key: string | undefined;
  for (const { key: candidate, payload } of pending) {
    const matches = ordinary
      ? matchesQuestionnaireAnswers(payload, rows)
      : payload.confirmation?.confirmMessage === text;
    if (!matches) continue;
    if (key !== undefined) return;
    key = candidate;
  }
  return key;
}

export function planOpenInteractions(log: PiRpcActivityEntry[]) {
  const partsByIndex = new Map<number, InteractionMessagePart[]>();
  const questionnaireIndexes = new Set<number>();
  const activeReplyRows = new Set<number>();
  let openReplies: OpenQuickReplies | undefined;
  const pending = new Map<string, OpenQuestionnaire>();
  const answersByKey = new Map<string, AnswerSource>();
  const questionnaireAnswerKeys = new Map<number, string>();
  let latestKey: string | undefined;

  function register(location: InteractionLocation, payload: QuestionnairePayload) {
    latestKey = location.key;
    pending.set(location.key, { ...location, payload });
  }

  function retireReplies() {
    activeReplyRows.clear();
    openReplies = undefined;
  }

  function settle(key: string | undefined, source: AnswerSource, index: number) {
    if (key === undefined || !pending.delete(key)) return;
    answersByKey.set(key, source);
    if (source === "operator") questionnaireAnswerKeys.set(index, key);
  }

  for (const [index, entry] of log.entries()) {
    if (entry.type === "text") {
      const parts = parseInteractionMessageParts(entry.delta);
      if (!parts) continue;
      partsByIndex.set(index, parts);
      for (const [partIndex, part] of parts.entries()) {
        const location = { index, partIndex, key: interactionProtocolKey(entry, index, partIndex) };
        if (part.type === "questionnaire") {
          questionnaireIndexes.add(index);
          register(location, part.payload);
        } else if (part.type === "replies") {
          activeReplyRows.add(index);
          openReplies = { ...location, labels: part.labels };
        }
      }
    } else if (entry.type === "tool-use" && entry.name === "questionnaire") {
      const payload = parseQuestionnairePayload(entry.input);
      if (payload) register({ index, partIndex: 0, key: `tool:${entry.id}` }, payload);
      else latestKey = undefined;
    } else if (
      entry.type === "compact" &&
      (entry.containsQuestionnaire ||
        (entry.originalType === "tool-use" && entry.toolName === "questionnaire"))
    ) {
      latestKey = undefined;
    } else if (entry.type === "user-input") {
      retireReplies();
      if (pending.size) {
        settle(
          entry.questionnaireAnswerKey ??
            matchTranscriptAnswer(pending.values(), entry.text, "operator"),
          "operator",
          index,
        );
      }
    } else if (entry.type === "compact" && entry.originalType === "user-input") {
      retireReplies();
      settle(entry.questionnaireAnswerKey, "operator", index);
    } else if (pending.size || openReplies) {
      const decisions = deliveryDecisions(entry);
      if (decisions.length) retireReplies();
      for (const { text, questionnaire } of decisions) {
        if (questionnaire) {
          settle(
            matchTranscriptAnswer(pending.values(), text, "coordinator"),
            "coordinator",
            index,
          );
        }
      }
    }
  }
  const openQuestion = latestKey === undefined ? undefined : pending.get(latestKey);
  return {
    openQuestion,
    openReplies,
    activeReplyRows,
    partsByIndex,
    answersByKey,
    questionnaireAnswerKeys,
    questionnaireIndexes,
  };
}

export function compactSessionActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  const {
    openQuestion,
    activeReplyRows: keepFull,
    questionnaireIndexes,
    questionnaireAnswerKeys,
  } = planOpenInteractions(log);
  const options = { questionnaireIndexes, questionnaireAnswerKeys, keepFull };
  if (!openQuestion) return trimAndCompactActivity(log, options);
  const { index } = openQuestion;
  keepFull.add(index);
  const use = log[index];
  if (use.type === "tool-use") {
    const result = log.findIndex(
      (entry, i) => i > index && entry.type === "tool-result" && entry.toolUseId === use.id,
    );
    if (result !== -1) keepFull.add(result);
  }
  return trimAndCompactActivity(log, options);
}
