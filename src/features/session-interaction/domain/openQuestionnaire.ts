import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { trimAndCompactActivity } from "../../../shared/piRpcActivityLog";
import {
  QUESTIONNAIRE_ANSWERS_PREFIX,
  parsePivanQuestionnaireMessageParts,
  parseQuestionnairePayload,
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

function answerSource(
  entry: PiRpcActivityEntry,
  payload: QuestionnairePayload,
): AnswerSource | undefined {
  const confirmation = payload.confirmation?.confirmMessage;
  if (entry.type === "user-input") {
    if (entry.text.startsWith(QUESTIONNAIRE_ANSWERS_PREFIX) || entry.text === confirmation)
      return "operator";
  }
  if (
    entry.type === "compact" &&
    entry.originalType === "user-input" &&
    entry.questionnaireAnswer
  ) {
    return "operator";
  }
  if (entry.type !== "status" && !(entry.type === "compact" && entry.originalType === "status"))
    return;
  if (entry.delivery) {
    return entry.delivery.inputs.some(
      (input) => input.kind === "message" && input.decision && Boolean(input.answers?.length),
    )
      ? "coordinator"
      : undefined;
  }
  const status = entry.type === "status" ? entry.status : entry.detail;
  if (
    status?.startsWith("[Pivan session delivery]\n") &&
    /\nOperator decision via coordinator [^\n]+:\n\{"text":"Questionnaire answers:\\n- /.test(
      status,
    )
  ) {
    return "coordinator";
  }
}

export function planQuestionnaires(log: PiRpcActivityEntry[]) {
  const partsByIndex = new Map<number, QuestionnaireMessageParts>();
  const answersByKey = new Map<string, AnswerSource>();
  const questionnaireAnswerIndexes = new Set<number>();
  let openQuestion: OpenQuestionnaire | undefined;

  for (const [index, entry] of log.entries()) {
    if (entry.type === "text") {
      const parts = parsePivanQuestionnaireMessageParts(entry.delta);
      if (!parts) continue;
      partsByIndex.set(index, parts);
      for (const [partIndex, part] of parts.entries()) {
        if (part.type === "questionnaire") {
          openQuestion = {
            index,
            key: questionnaireProtocolInstanceKey(entry, index, partIndex),
            payload: part.payload,
          };
        }
      }
    } else if (entry.type === "tool-use" && entry.name === "questionnaire") {
      const payload = parseQuestionnairePayload(entry.input);
      openQuestion = payload ? { index, key: `tool:${entry.id}`, payload } : undefined;
    } else if (
      entry.type === "compact" &&
      (entry.containsQuestionnaire ||
        (entry.originalType === "tool-use" && entry.toolName === "questionnaire"))
    ) {
      openQuestion = undefined;
    } else if (openQuestion) {
      const source = answerSource(entry, openQuestion.payload);
      if (source) {
        answersByKey.set(openQuestion.key, source);
        if (source === "operator") questionnaireAnswerIndexes.add(index);
        openQuestion = undefined;
      }
    }
  }
  return { openQuestion, partsByIndex, answersByKey, questionnaireAnswerIndexes };
}

export function compactSessionActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  const {
    openQuestion,
    partsByIndex: questionnaireIndexes,
    questionnaireAnswerIndexes,
  } = planQuestionnaires(log);
  const options = { questionnaireIndexes, questionnaireAnswerIndexes };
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
