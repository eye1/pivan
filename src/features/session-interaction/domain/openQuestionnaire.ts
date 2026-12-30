import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { answeredMarks, hideAnsweredMarks } from "../../../shared/piAnsweredMark";
import { trimAndCompactActivity } from "../../../shared/piRpcActivityLog";
import {
  QUESTIONNAIRE_ANSWERS_PREFIX,
  matchesQuestionnaireAnswers,
  parseInteractionMessageParts,
  parseQuestionnairePayload,
  questionnaireAnswerRows,
  type InteractionMessagePart,
  type QuestionnairePayload,
  type QuestionnaireQuestion,
} from "./questionnaire";

interface InteractionLocation {
  index: number;
  partIndex: number;
  key: string;
}

type OpenQuestionnaire = InteractionLocation & { payload: QuestionnairePayload };
type OpenQuickReplies = InteractionLocation & { labels: string[] };

export type PiWatcher = "coordinator" | "duty";
export type AnswerSource = "operator" | "chat" | PiWatcher | `${PiWatcher}-partial`;

/** The label of a form settled without being sent; such a form offers nothing to send. */
export function settledAnswerLabel(source: AnswerSource | undefined): string | undefined {
  if (!source || source === "operator") return;
  if (source === "chat") return "Answered in chat";
  const by = source.startsWith("duty") ? "Duty" : "coordinator";
  return `${source.endsWith("-partial") ? "Partly answered" : "Answered"} by ${by}`;
}

export function interactionProtocolKey(
  entry: Extract<PiRpcActivityEntry, { type: "text" }>,
  index: number,
  partIndex: number,
): string {
  return `protocol:${entry.traceId ?? `${index}:${entry.ts}`}:part:${partIndex}`;
}

function deliveryDecisions(entry: PiRpcActivityEntry): Array<{ text: string; by?: PiWatcher }> {
  if (entry.type !== "status" && !(entry.type === "compact" && entry.originalType === "status"))
    return [];
  if (entry.delivery) {
    return entry.delivery.inputs.flatMap((input) =>
      input.kind === "message" && input.decision
        ? [{ text: input.text, by: input.answers?.length ? watcher(input.duty) : undefined }]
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
        ? [{ text: message.text, by: watcher(source === "Decision from duty session") }]
        : [];
    } catch {
      return [];
    }
  });
}

function watcher(duty: boolean | undefined): PiWatcher {
  return duty ? "duty" : "coordinator";
}

function answersQuestion(row: string, { id }: QuestionnaireQuestion): boolean {
  return (
    (row.includes(`(${id}):`) || row.startsWith(`- ${id}:`)) &&
    !row.trimEnd().endsWith("unanswered")
  );
}

function watcherSettlements(pending: Iterable<OpenQuestionnaire>, text: string, by: PiWatcher) {
  const rows = questionnaireAnswerRows(text);
  return [...pending].flatMap(({ key, payload }) => {
    const answered = payload.questions.filter((question) =>
      rows.some((row) => answersQuestion(row, question)),
    ).length;
    if (payload.confirmation || !answered) return [];
    const source: AnswerSource = answered === payload.questions.length ? by : `${by}-partial`;
    return [{ key, source }];
  });
}

function matchTranscriptAnswer(
  pending: Iterable<OpenQuestionnaire>,
  text: string,
): string | undefined {
  const ordinary = text.startsWith(QUESTIONNAIRE_ANSWERS_PREFIX);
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
  const draftableKeys = new Set<string>();
  const answeredKeys = new Map<number, string[]>();
  const heardKeys = new Set<string>();
  let latestKey: string | undefined;

  function register(location: InteractionLocation, payload: QuestionnairePayload) {
    latestKey = location.key;
    pending.set(location.key, { ...location, payload });
    draftableKeys.add(location.key);
  }

  function retireReplies() {
    activeReplyRows.clear();
    openReplies = undefined;
  }

  function hearOperator() {
    for (const key of pending.keys()) heardKeys.add(key);
  }

  function settleMarked(ids: string[], index: number) {
    const marked = new Set(ids);
    const newest = [...pending.values()].reverse().find(({ payload }) => {
      const asked = new Set(payload.questions.map(({ id }) => id));
      return asked.size === marked.size && ids.every((id) => asked.has(id));
    });
    if (newest && heardKeys.has(newest.key)) settle(newest.key, "chat", index);
  }

  function settle(key: string | undefined, source: AnswerSource, index: number) {
    if (key === undefined || !pending.delete(key)) return;
    draftableKeys.delete(key);
    answersByKey.set(key, source);
    if (source === "operator") questionnaireAnswerKeys.set(index, key);
    if (source === "chat") answeredKeys.set(index, [...(answeredKeys.get(index) ?? []), key]);
  }

  for (const [index, entry] of log.entries()) {
    if (entry.type === "compact") {
      for (const key of entry.answeredKeys ?? []) settle(key, "chat", index);
    }
    if (entry.type === "text") {
      // Before this message registers its own forms: a mark names an earlier one.
      for (const ids of answeredMarks(entry.delta)) settleMarked(ids, index);
      const parts = parseInteractionMessageParts(hideAnsweredMarks(entry.delta));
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
          entry.questionnaireAnswerKey ?? matchTranscriptAnswer(pending.values(), entry.text),
          "operator",
          index,
        );
      }
      hearOperator();
      draftableKeys.clear();
    } else if (entry.type === "compact" && entry.originalType === "user-input") {
      retireReplies();
      settle(entry.questionnaireAnswerKey, "operator", index);
      hearOperator();
      draftableKeys.clear();
    } else if (pending.size || openReplies) {
      const decisions = deliveryDecisions(entry);
      if (decisions.length) {
        retireReplies();
        hearOperator();
      }
      for (const { text, by } of decisions) {
        if (!by || !text.startsWith(QUESTIONNAIRE_ANSWERS_PREFIX)) continue;
        for (const { key, source } of watcherSettlements(pending.values(), text, by)) {
          settle(key, source, index);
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
    answeredKeys,
    questionnaireIndexes,
    draftableKeys,
  };
}

export function hasOpenFormDraft(log: PiRpcActivityEntry[], draftKeys: string[]): boolean {
  if (draftKeys.length === 0) return false;
  const { draftableKeys } = planOpenInteractions(log);
  return draftKeys.some((key) => draftableKeys.has(key));
}

export function compactSessionActivity(log: PiRpcActivityEntry[]): PiRpcActivityEntry[] {
  const {
    openQuestion,
    activeReplyRows: keepFull,
    questionnaireIndexes,
    questionnaireAnswerKeys,
    answeredKeys,
  } = planOpenInteractions(log);
  const options = { questionnaireIndexes, questionnaireAnswerKeys, answeredKeys, keepFull };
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
