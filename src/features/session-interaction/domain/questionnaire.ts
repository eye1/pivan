export const QUESTIONNAIRE_ANSWERS_PREFIX = "Questionnaire answers:\n";

type QuestionnaireOption = {
  value: string;
  label: string;
  description?: string;
};

export type QuestionnaireQuestion = {
  id: string;
  label: string;
  prompt: string;
  options: QuestionnaireOption[];
  allowOther: boolean;
  multiSelect?: true;
};

export type QuestionnaireAnswer = {
  id: string;
  value: string;
  label: string;
  wasCustom: boolean;
};

export type QuestionnaireDraft = {
  answersByQuestionId: Record<string, QuestionnaireAnswer>;
  multiAnswersByQuestionId: Record<string, QuestionnaireAnswer[]>;
  otherTextByQuestionId: Record<string, string>;
  confirmationComment: string;
  generalComment: string;
};

export type QuestionnaireDraftsByInstance = Record<string, QuestionnaireDraft>;

export function createEmptyQuestionnaireDraft(): QuestionnaireDraft {
  return {
    answersByQuestionId: {},
    multiAnswersByQuestionId: {},
    otherTextByQuestionId: {},
    confirmationComment: "",
    generalComment: "",
  };
}

export function isEmptyQuestionnaireDraft(draft: QuestionnaireDraft): boolean {
  return (
    Object.keys(draft.answersByQuestionId).length === 0 &&
    Object.keys(draft.multiAnswersByQuestionId ?? {}).length === 0 &&
    Object.keys(draft.otherTextByQuestionId).length === 0 &&
    draft.confirmationComment === "" &&
    (draft.generalComment ?? "") === ""
  );
}

export type ConfirmationQuestionnaire = {
  confirmLabel: string;
  confirmMessage: string;
  commentLabel: string;
  commentPlaceholder: string;
};

export type QuestionnairePayload = {
  title?: string;
  questions: QuestionnaireQuestion[];
  confirmation?: ConfirmationQuestionnaire;
};

const DEFAULT_CONFIRMATION_MESSAGE = "Confirmation: create the task ticket as drafted.";

const PIVAN_QUESTIONNAIRE_TYPE = "pivan-questionnaire";
const PIVAN_REPLIES_TYPE = "pivan-replies";
const CONFIRMATION_STYLE_VALUES = new Set(["confirmation", "confirm", "final-confirmation"]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function cleanString(value: unknown): string | null {
  const stringValue = asString(value)?.trim();
  return stringValue ? stringValue : null;
}

function parseOption(value: unknown): QuestionnaireOption | null {
  if (typeof value === "string") return { value, label: value };
  const raw = asRecord(value);
  if (!raw) return null;
  const optionValue = asString(raw.value) ?? asString(raw.label);
  const label = asString(raw.label) ?? optionValue;
  if (!optionValue || !label) return null;
  return {
    value: optionValue,
    label,
    ...(asString(raw.description) ? { description: asString(raw.description)! } : {}),
  };
}

function parseQuestion(value: unknown, index: number): QuestionnaireQuestion | null {
  const raw = asRecord(value);
  if (!raw) return null;
  const prompt = asString(raw.prompt) ?? asString(raw.title) ?? asString(raw.message);
  const id = asString(raw.id) ?? `q${index + 1}`;
  const label = asString(raw.label) ?? `Q${index + 1}`;
  const options = Array.isArray(raw.options)
    ? raw.options.flatMap((item) => parseOption(item) ?? [])
    : [];
  if (!prompt || options.length === 0) return null;
  return {
    id,
    label,
    prompt,
    options,
    allowOther: raw.allowOther !== false,
    ...(raw.multiSelect === true ? { multiSelect: true as const } : {}),
  };
}

function hasConfirmationStyle(raw: Record<string, unknown>): boolean {
  const style =
    cleanString(raw.style) ??
    cleanString(raw.mode) ??
    cleanString(raw.kind) ??
    cleanString(raw.variant) ??
    cleanString(raw.questionnaireStyle);
  if (style && CONFIRMATION_STYLE_VALUES.has(style.toLowerCase())) return true;
  return raw.confirmation === true || raw.confirmationStyle === true;
}

function parseConfirmationConvention(
  raw: Record<string, unknown>,
  questions: QuestionnaireQuestion[],
): ConfirmationQuestionnaire | null {
  if (questions.length !== 1) return null;
  const existingConfirmation = asRecord(raw.confirmation);
  if (existingConfirmation) {
    return {
      confirmLabel: cleanString(existingConfirmation.confirmLabel) ?? "Confirm",
      confirmMessage:
        cleanString(existingConfirmation.confirmMessage) ?? DEFAULT_CONFIRMATION_MESSAGE,
      commentLabel: cleanString(existingConfirmation.commentLabel) ?? "Comment / request changes",
      commentPlaceholder:
        cleanString(existingConfirmation.commentPlaceholder) ??
        "Type a comment or requested change instead…",
    };
  }
  if (!hasConfirmationStyle(raw)) return null;
  const question = questions[0];
  const primaryOption = question.options[0];
  return {
    confirmLabel: cleanString(raw.confirmLabel) ?? primaryOption?.label ?? "Confirm",
    confirmMessage:
      cleanString(raw.confirmMessage) ??
      cleanString(raw.confirmationMessage) ??
      DEFAULT_CONFIRMATION_MESSAGE,
    commentLabel: cleanString(raw.commentLabel) ?? "Comment / request changes",
    commentPlaceholder:
      cleanString(raw.commentPlaceholder) ?? "Type a comment or requested change instead…",
  };
}

export function parseQuestionnairePayload(input: unknown): QuestionnairePayload | null {
  const raw = asRecord(input);
  if (!raw || !Array.isArray(raw.questions)) return null;
  const title = asString(raw.title)?.trim();
  const questions = raw.questions.flatMap((item, index) => parseQuestion(item, index) ?? []);
  if (questions.length === 0) return null;
  const confirmation = parseConfirmationConvention(raw, questions);
  return { ...(title ? { title } : {}), questions, ...(confirmation ? { confirmation } : {}) };
}

function parsePivanQuestionnaireObject(value: unknown): QuestionnairePayload | null {
  const raw = asRecord(value);
  if (!raw || raw.type !== PIVAN_QUESTIONNAIRE_TYPE) return null;
  return parseQuestionnairePayload(raw);
}

type JsonCandidate = {
  jsonText: string;
  start: number;
  end: number;
  jsonFence?: boolean;
};

type InteractionBlock =
  { type: "questionnaire"; payload: QuestionnairePayload } | { type: "replies"; labels: string[] };

export type InteractionMessagePart = { type: "text"; text: string } | InteractionBlock;

function parseQuickReplyLabels(value: unknown): string[] | null {
  const raw = asRecord(value);
  if (!raw || raw.type !== PIVAN_REPLIES_TYPE || Object.keys(raw).length !== 2) return null;
  const replies: unknown = raw.replies;
  if (!Array.isArray(replies) || replies.length < 2 || replies.length > 4) return null;
  const labels = replies.map(cleanString);
  if (!labels.every((label): label is string => label !== null && !label.startsWith("/"))) {
    return null;
  }
  return labels;
}

function jsonCandidatesFromText(text: string): JsonCandidate[] {
  const candidates: JsonCandidate[] = [];
  const fencePattern = /(```|~~~)(json|pivan-questionnaire)?\s*([\s\S]*?)(```|~~~)/gi;
  for (const match of text.matchAll(fencePattern)) {
    if (match.index === undefined || !match[3]?.trim()) continue;
    candidates.push({
      jsonText: match[3].trim(),
      start: match.index,
      end: match.index + match[0].length,
      jsonFence: match[2]?.toLowerCase() === "json" && match[1] === match[4],
    });
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    const leadingWhitespaceLength = text.length - text.trimStart().length;
    candidates.push({
      jsonText: trimmed,
      start: leadingWhitespaceLength,
      end: leadingWhitespaceLength + trimmed.length,
    });
  }
  return candidates;
}

function parseInteractionBlock({ jsonText, jsonFence }: JsonCandidate): InteractionBlock | null {
  try {
    const parsed: unknown = JSON.parse(jsonText);
    const payload = parsePivanQuestionnaireObject(parsed);
    if (payload) return { type: "questionnaire", payload };
    const labels = jsonFence ? parseQuickReplyLabels(parsed) : null;
    return labels ? { type: "replies", labels } : null;
  } catch {
    return null;
  }
}

export function parseInteractionMessageParts(text: string): InteractionMessagePart[] | null {
  if (
    !text.includes(PIVAN_QUESTIONNAIRE_TYPE) &&
    !text.includes(PIVAN_REPLIES_TYPE) &&
    !text.includes("\\")
  ) {
    return null;
  }
  const blocks = jsonCandidatesFromText(text)
    .flatMap((candidate) => {
      const part = parseInteractionBlock(candidate);
      return part ? [{ ...candidate, part }] : [];
    })
    .sort((a, b) => a.start - b.start);
  if (blocks.length === 0) return null;

  const parts: InteractionMessagePart[] = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start < cursor) continue;
    if (block.start > cursor) parts.push({ type: "text", text: text.slice(cursor, block.start) });
    parts.push(block.part);
    cursor = block.end;
  }
  if (cursor < text.length) parts.push({ type: "text", text: text.slice(cursor) });
  return parts;
}

export function isConfirmationQuestionnaire(
  payload: QuestionnairePayload,
): payload is QuestionnairePayload & { confirmation: ConfirmationQuestionnaire } {
  return Boolean(payload.confirmation);
}

export function isQuestionnaireQuestionAnswered(
  question: QuestionnaireQuestion,
  draft: Pick<QuestionnaireDraft, "answersByQuestionId" | "multiAnswersByQuestionId">,
): boolean {
  if (question.multiSelect) {
    const selections = draft.multiAnswersByQuestionId?.[question.id] ?? [];
    return (
      selections.length > 0 &&
      selections.every((selection) => !selection.wasCustom || selection.label.trim())
    );
  }
  const answer = draft.answersByQuestionId[question.id];
  return Boolean(answer && (!answer.wasCustom || answer.label.trim()));
}

export function collectQuestionnaireAnswers(draft: QuestionnaireDraft): QuestionnaireAnswer[] {
  return [
    ...Object.values(draft.answersByQuestionId),
    ...Object.values(draft.multiAnswersByQuestionId ?? {}).flat(),
  ];
}

function questionAnswerHeading({ label, id }: QuestionnaireQuestion): string {
  return `- ${label} (${id}):`;
}

export function readableAnswers(text: string, { showHeading = true } = {}): string {
  if (!text.startsWith(QUESTIONNAIRE_ANSWERS_PREFIX)) return text;
  const body = showHeading ? text : text.slice(QUESTIONNAIRE_ANSWERS_PREFIX.length);
  return body.replace(/^(- .+?) \([\w.-]+\):/gm, "$1:");
}

export function questionnaireAnswerRows(text: string): string[] {
  if (!text.startsWith(QUESTIONNAIRE_ANSWERS_PREFIX)) return [];
  return text
    .slice(QUESTIONNAIRE_ANSWERS_PREFIX.length)
    .split("\n\nAdditional comments:\n", 1)[0]
    .split("\n")
    .filter((line) => line.startsWith("- "));
}

export function matchesQuestionnaireAnswers(
  payload: QuestionnairePayload,
  rows: string[],
): boolean {
  return (
    !payload.confirmation &&
    rows.length === payload.questions.length &&
    payload.questions.every((question, index) => {
      const heading = questionAnswerHeading(question);
      return rows[index] === heading || rows[index].startsWith(`${heading} `);
    })
  );
}

function formatAnswerText(answer: QuestionnaireAnswer): string {
  const prefix = answer.wasCustom ? "user wrote" : "user selected";
  const valueSuffix = answer.label === answer.value ? "" : ` [${answer.value}]`;
  return `${prefix}: ${answer.label}${valueSuffix}`;
}

function formatMultiSelectLines(
  question: QuestionnaireQuestion,
  selections: QuestionnaireAnswer[],
): string[] {
  const listed = question.options.flatMap((option) =>
    selections.filter((selection) => !selection.wasCustom && selection.value === option.value),
  );
  const custom = selections.filter((selection) => selection.wasCustom && selection.label.trim());
  const entries = [...listed, ...custom];
  const heading = questionAnswerHeading(question);
  if (entries.length === 0) return [`${heading} unanswered`];
  return [
    heading,
    ...entries.map((entry) => `  - ${formatAnswerText(entry).replace(/\r?\n/g, "\n      ")}`),
  ];
}

export function formatQuestionnaireAnswers(
  payload: QuestionnairePayload,
  answers: QuestionnaireAnswer[],
  generalComment = "",
): string {
  const answerById = new Map(answers.map((answer) => [answer.id, answer]));
  const lines = payload.questions.flatMap((question) => {
    if (question.multiSelect) {
      return formatMultiSelectLines(
        question,
        answers.filter((answer) => answer.id === question.id),
      );
    }
    const answer = answerById.get(question.id);
    return [
      `${questionAnswerHeading(question)} ${answer ? formatAnswerText(answer) : "unanswered"}`,
    ];
  });
  const comment = generalComment.trim();
  const commentSection = comment ? `\n\nAdditional comments:\n${comment}` : "";
  return `${QUESTIONNAIRE_ANSWERS_PREFIX}${lines.join("\n")}${commentSection}`;
}
