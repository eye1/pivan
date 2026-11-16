type QuestionnaireOption = {
  value: string;
  label: string;
  description?: string;
};

type QuestionnaireQuestion = {
  id: string;
  label: string;
  prompt: string;
  options: QuestionnaireOption[];
  allowOther: boolean;
};

export type QuestionnaireAnswer = {
  id: string;
  value: string;
  label: string;
  wasCustom: boolean;
};

export type QuestionnaireDraft = {
  answersByQuestionId: Record<string, QuestionnaireAnswer>;
  otherTextByQuestionId: Record<string, string>;
  confirmationComment: string;
  generalComment: string;
  submitted: boolean;
};

export type QuestionnaireDraftsByInstance = Record<string, QuestionnaireDraft>;

export function createEmptyQuestionnaireDraft(): QuestionnaireDraft {
  return {
    answersByQuestionId: {},
    otherTextByQuestionId: {},
    confirmationComment: "",
    generalComment: "",
    submitted: false,
  };
}

export function isEmptyQuestionnaireDraft(draft: QuestionnaireDraft): boolean {
  return (
    Object.keys(draft.answersByQuestionId).length === 0 &&
    Object.keys(draft.otherTextByQuestionId).length === 0 &&
    draft.confirmationComment === "" &&
    (draft.generalComment ?? "") === "" &&
    !draft.submitted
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
const LEGACY_QUESTIONNAIRE_TYPE = "repohub-questionnaire";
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
  if (!raw || (raw.type !== PIVAN_QUESTIONNAIRE_TYPE && raw.type !== LEGACY_QUESTIONNAIRE_TYPE)) {
    return null;
  }
  return parseQuestionnairePayload(raw);
}

type JsonCandidate = {
  jsonText: string;
  start: number;
  end: number;
};

export type PivanQuestionnaireMessagePart =
  { type: "text"; text: string } | { type: "questionnaire"; payload: QuestionnairePayload };

function jsonCandidatesFromText(text: string): JsonCandidate[] {
  const candidates: JsonCandidate[] = [];
  const fencePattern = /(?:```|~~~)(?:json)?\s*([\s\S]*?)(?:```|~~~)/gi;
  for (const match of text.matchAll(fencePattern)) {
    if (match.index === undefined || !match[1]?.trim()) continue;
    candidates.push({
      jsonText: match[1].trim(),
      start: match.index,
      end: match.index + match[0].length,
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

function parsePivanQuestionnaireBlocks(text: string) {
  return jsonCandidatesFromText(text).flatMap((candidate) => {
    try {
      const parsed = JSON.parse(candidate.jsonText) as unknown;
      const payload = parsePivanQuestionnaireObject(parsed);
      return payload ? [{ ...candidate, payload }] : [];
    } catch {
      // Ignore non-JSON fenced blocks and keep scanning.
      return [];
    }
  });
}

export function parsePivanQuestionnaireMessageParts(
  text: string,
): PivanQuestionnaireMessagePart[] | null {
  // Without a literal protocol type or an escaped string, no block can match.
  // Keep the original decoder for escaped JSON keys and values.
  if (
    !text.includes(PIVAN_QUESTIONNAIRE_TYPE) &&
    !text.includes(LEGACY_QUESTIONNAIRE_TYPE) &&
    !text.includes("\\")
  ) {
    return null;
  }
  const blocks = parsePivanQuestionnaireBlocks(text).sort((a, b) => a.start - b.start);
  if (blocks.length === 0) return null;

  const parts: PivanQuestionnaireMessagePart[] = [];
  let cursor = 0;
  for (const block of blocks) {
    if (block.start < cursor) continue;
    if (block.start > cursor) parts.push({ type: "text", text: text.slice(cursor, block.start) });
    parts.push({ type: "questionnaire", payload: block.payload });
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

export function formatQuestionnaireAnswers(
  payload: QuestionnairePayload,
  answers: QuestionnaireAnswer[],
  generalComment = "",
): string {
  const answerById = new Map(answers.map((answer) => [answer.id, answer]));
  const lines = payload.questions.map((question) => {
    const answer = answerById.get(question.id);
    if (!answer) return `- ${question.label} (${question.id}): unanswered`;
    const prefix = answer.wasCustom ? "user wrote" : "user selected";
    const valueSuffix = answer.label === answer.value ? "" : ` [${answer.value}]`;
    return `- ${question.label} (${question.id}): ${prefix}: ${answer.label}${valueSuffix}`;
  });
  const comment = generalComment.trim();
  const commentSection = comment ? `\n\nAdditional comments:\n${comment}` : "";
  return `Questionnaire answers:\n${lines.join("\n")}${commentSection}`;
}
