import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { trimAndCompactActivity } from "../../../shared/piRpcActivityLog";
import {
  QUESTIONNAIRE_ANSWERS_PREFIX,
  matchesQuestionnaireAnswers,
  parsePivanQuestionnaireMessageParts,
  parseQuestionnairePayload,
  questionnaireAnswerRows,
  type QuestionnairePayload,
} from "./questionnaire";

export type QuestionnaireMessageParts = NonNullable<
  ReturnType<typeof parsePivanQuestionnaireMessageParts>
>;

interface OpenQuestionnaire {
  index: number;
  key: string;
  payload: QuestionnairePayload;
}

type AnswerSource = "operator" | "coordinator";

export function questionnaireProtocolInstanceKey(
  entry: Extract<PiRpcActivityEntry, { type: "text" }>,
  index: number,
  partIndex: number,
): string {
  return `protocol:${entry.traceId ?? `${index}:${entry.ts}`}:part:${partIndex}`;
}

function coordinatorAnswers(entry: PiRpcActivityEntry): string[] {
  if (entry.type !== "status" && !(entry.type === "compact" && entry.originalType === "status"))
    return [];
  if (entry.delivery) {
    return entry.delivery.inputs.flatMap((input) =>
      input.kind === "message" && input.decision && input.answers?.length ? [input.text] : [],
    );
  }
  const status = entry.type === "status" ? entry.status : entry.detail;
  if (!status?.startsWith("[Pivan session delivery]\n")) return [];
  return Array.from(
    status.matchAll(/\nOperator decision via coordinator [^\n]+:\n(\{[^\n]+\})/g),
  ).flatMap(([, raw]) => {
    try {
      const message = JSON.parse(raw) as { text?: unknown };
      return typeof message.text === "string" ? [message.text] : [];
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

export function planQuestionnaires(log: PiRpcActivityEntry[]) {
  const partsByIndex = new Map<number, QuestionnaireMessageParts>();
  const pending = new Map<string, OpenQuestionnaire>();
  const answersByKey = new Map<string, AnswerSource>();
  const questionnaireAnswerKeys = new Map<number, string>();
  let latestKey: string | undefined;

  function register(index: number, key: string, payload: QuestionnairePayload) {
    latestKey = key;
    pending.set(key, { index, key, payload });
  }

  function settle(key: string | undefined, source: AnswerSource, index: number) {
    if (key === undefined || !pending.delete(key)) return;
    answersByKey.set(key, source);
    if (source === "operator") questionnaireAnswerKeys.set(index, key);
  }

  for (const [index, entry] of log.entries()) {
    if (entry.type === "text") {
      const parts = parsePivanQuestionnaireMessageParts(entry.delta);
      if (!parts) continue;
      partsByIndex.set(index, parts);
      for (const [partIndex, part] of parts.entries()) {
        if (part.type === "questionnaire") {
          register(index, questionnaireProtocolInstanceKey(entry, index, partIndex), part.payload);
        }
      }
    } else if (entry.type === "tool-use" && entry.name === "questionnaire") {
      const payload = parseQuestionnairePayload(entry.input);
      if (payload) register(index, `tool:${entry.id}`, payload);
      else latestKey = undefined;
    } else if (
      entry.type === "compact" &&
      (entry.containsQuestionnaire ||
        (entry.originalType === "tool-use" && entry.toolName === "questionnaire"))
    ) {
      latestKey = undefined;
    } else if (pending.size) {
      if (entry.type === "user-input") {
        settle(
          entry.questionnaireAnswerKey ??
            matchTranscriptAnswer(pending.values(), entry.text, "operator"),
          "operator",
          index,
        );
      } else if (entry.type === "compact" && entry.originalType === "user-input") {
        settle(entry.questionnaireAnswerKey, "operator", index);
      } else {
        for (const text of coordinatorAnswers(entry)) {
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
  return { openQuestion, partsByIndex, answersByKey, questionnaireAnswerKeys };
}

export function compactSessionActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  const {
    openQuestion,
    partsByIndex: questionnaireIndexes,
    questionnaireAnswerKeys,
  } = planQuestionnaires(log);
  const options = { questionnaireIndexes, questionnaireAnswerKeys };
  if (!openQuestion) return trimAndCompactActivity(log, options);
  const { index } = openQuestion;
  const keepFull = new Set([index]);
  const use = log[index];
  if (use.type === "tool-use") {
    const result = log.findIndex(
      (entry, i) => i > index && entry.type === "tool-result" && entry.toolUseId === use.id,
    );
    if (result !== -1) keepFull.add(result);
  }
  return trimAndCompactActivity(log, { ...options, keepFull });
}
