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

const REPOHUB_QUESTIONNAIRE_TYPE = "repohub-questionnaire";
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

function parseRepoHubQuestionnaireObject(value: unknown): QuestionnairePayload | null {
  const raw = asRecord(value);
  if (!raw || raw.type !== REPOHUB_QUESTIONNAIRE_TYPE) return null;
  return parseQuestionnairePayload(raw);
}

function jsonCandidatesFromText(text: string): string[] {
  const candidates: string[] = [];
  const fencePattern = /(?:```|~~~)(?:json)?\s*([\s\S]*?)(?:```|~~~)/gi;
  for (const match of text.matchAll(fencePattern)) {
    if (match[1]?.trim()) candidates.push(match[1].trim());
  }
  const trimmed = text.trim();
  if (trimmed.startsWith("{") && trimmed.endsWith("}")) candidates.push(trimmed);
  return candidates;
}

export function parseRepoHubQuestionnaireMessage(text: string): QuestionnairePayload | null {
  for (const candidate of jsonCandidatesFromText(text)) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      const payload = parseRepoHubQuestionnaireObject(parsed);
      if (payload) return payload;
    } catch {
      // Ignore non-JSON fenced blocks and keep scanning.
    }
  }
  return null;
}

export function isConfirmationQuestionnaire(
  payload: QuestionnairePayload,
): payload is QuestionnairePayload & { confirmation: ConfirmationQuestionnaire } {
  return Boolean(payload.confirmation);
}

export function formatQuestionnaireAnswers(
  payload: QuestionnairePayload,
  answers: QuestionnaireAnswer[],
): string {
  const answerById = new Map(answers.map((answer) => [answer.id, answer]));
  const lines = payload.questions.map((question) => {
    const answer = answerById.get(question.id);
    if (!answer) return `- ${question.label} (${question.id}): unanswered`;
    const prefix = answer.wasCustom ? "user wrote" : "user selected";
    return `- ${question.label} (${question.id}): ${prefix}: ${answer.label} [${answer.value}]`;
  });
  return `Questionnaire answers:\n${lines.join("\n")}`;
}
