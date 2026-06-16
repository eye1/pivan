import { useId, useMemo, useState } from "react";
import {
  formatQuestionnaireAnswers,
  parseQuestionnairePayload,
  type QuestionnaireAnswer,
  type QuestionnairePayload,
} from "../lib/questionnaire";

export function QuestionnaireToolWidget({
  input,
  disabled = false,
  showHeader = true,
  onSubmitAnswers,
}: {
  input: unknown;
  resultContent?: string;
  isError?: boolean;
  disabled?: boolean;
  showHeader?: boolean;
  onSubmitAnswers?: (message: string) => void;
}) {
  const payload = useMemo(() => parseQuestionnairePayload(input), [input]);
  const widgetId = useId();
  const [answers, setAnswers] = useState<Record<string, QuestionnaireAnswer>>({});
  const [submitted, setSubmitted] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!payload) {
    return <pre className="pi-entry-pre">{JSON.stringify(input, null, 2)}</pre>;
  }

  const allAnswered = payload.questions.every((question) => {
    const answer = answers[question.id];
    return Boolean(answer && (!answer.wasCustom || answer.label.trim()));
  });
  const canSubmit = Boolean(onSubmitAnswers) && allAnswered && !submitted && !disabled;

  function submit({ closeDialog = false }: { closeDialog?: boolean } = {}) {
    if (!canSubmit || !payload) return;
    onSubmitAnswers?.(formatQuestionnaireAnswers(payload, Object.values(answers)));
    setSubmitted(true);
    if (closeDialog) setDialogOpen(false);
  }

  function updateAnswer(answer: QuestionnaireAnswer) {
    setAnswers((current) => ({
      ...current,
      [answer.id]: answer,
    }));
  }

  const questionCount = `${payload.questions.length} question${payload.questions.length === 1 ? "" : "s"}`;
  const dialogTitle = payload.title ?? "Questionnaire";

  return (
    <div className="pi-questionnaire-widget" aria-label="Questionnaire">
      {showHeader ? (
        <div className="pi-questionnaire-header">
          <strong>Questionnaire</strong>
          <span className="pi-tool-meta">{questionCount}</span>
        </div>
      ) : null}
      <QuestionnaireQuestionList
        payload={payload}
        answers={answers}
        disabled={submitted || disabled}
        onAnswer={updateAnswer}
        namePrefix={`${widgetId}-inline`}
      />
      <div className="pi-questionnaire-actions">
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={submitted}
          onClick={() => setDialogOpen(true)}
        >
          Open in dialog
        </button>
        <button
          type="button"
          className="secondary-button compact-button active-toggle"
          disabled={!canSubmit}
          onClick={() => submit()}
        >
          {submitted ? "Answers sent" : "Send answers to Pi"}
        </button>
        {!allAnswered ? (
          <span className="pi-tool-meta">Answer all questions to continue.</span>
        ) : null}
      </div>
      {dialogOpen ? (
        <div className="modal-backdrop" role="presentation" onClick={() => setDialogOpen(false)}>
          <div
            className="modal-card pi-questionnaire-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby={`${widgetId}-dialog-title`}
            onClick={(event) => event.stopPropagation()}
          >
            <div className="pi-questionnaire-dialog-header">
              <div>
                <div id={`${widgetId}-dialog-title`} className="hero-title modal-title">
                  {dialogTitle}
                </div>
                <div className="modal-help-text">{questionCount}</div>
              </div>
              <button
                type="button"
                className="secondary-button compact-button"
                onClick={() => setDialogOpen(false)}
              >
                Close
              </button>
            </div>
            <QuestionnaireQuestionList
              payload={payload}
              answers={answers}
              disabled={submitted || disabled}
              onAnswer={updateAnswer}
              namePrefix={`${widgetId}-dialog`}
            />
            <div className="pi-questionnaire-actions pi-questionnaire-dialog-actions">
              <button
                type="button"
                className="secondary-button compact-button active-toggle"
                disabled={!canSubmit}
                onClick={() => submit({ closeDialog: true })}
              >
                {submitted ? "Answers sent" : "Send answers to Pi"}
              </button>
              {!allAnswered ? (
                <span className="pi-tool-meta">Answer all questions to continue.</span>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function QuestionnaireQuestionList({
  payload,
  answers,
  disabled,
  onAnswer,
  namePrefix,
}: {
  payload: QuestionnairePayload;
  answers: Record<string, QuestionnaireAnswer>;
  disabled?: boolean;
  onAnswer: (answer: QuestionnaireAnswer) => void;
  namePrefix: string;
}) {
  return (
    <div className="pi-questionnaire-questions">
      {payload.questions.map((question, questionIndex) => (
        <QuestionnaireQuestionView
          key={question.id}
          payload={payload}
          questionIndex={questionIndex}
          answer={answers[question.id]}
          disabled={disabled}
          onAnswer={onAnswer}
          namePrefix={namePrefix}
        />
      ))}
    </div>
  );
}

function QuestionnaireQuestionView({
  payload,
  questionIndex,
  answer,
  disabled,
  onAnswer,
  namePrefix,
}: {
  payload: QuestionnairePayload;
  questionIndex: number;
  answer?: QuestionnaireAnswer;
  disabled?: boolean;
  onAnswer: (answer: QuestionnaireAnswer) => void;
  namePrefix: string;
}) {
  const question = payload.questions[questionIndex];
  const otherId = `${question.id}::__other__`;
  const isOtherSelected = answer?.wasCustom ?? false;

  return (
    <fieldset className="pi-questionnaire-question">
      <legend>
        <span className="pi-questionnaire-label">{question.label}</span>
        <span className="pi-tool-meta">
          {questionIndex + 1}/{payload.questions.length}
        </span>
      </legend>
      <div className="pi-questionnaire-prompt">{question.prompt}</div>
      <div className="pi-questionnaire-options">
        {question.options.map((option) => (
          <label key={option.value} className="pi-questionnaire-option">
            <input
              type="radio"
              name={`${namePrefix}-${question.id}`}
              value={option.value}
              checked={!isOtherSelected && answer?.value === option.value}
              disabled={disabled}
              onChange={() =>
                onAnswer({
                  id: question.id,
                  value: option.value,
                  label: option.label,
                  wasCustom: false,
                })
              }
            />
            <span>
              <strong>{option.label}</strong>
              {option.description ? <small>{option.description}</small> : null}
            </span>
          </label>
        ))}
        {question.allowOther ? (
          <label className="pi-questionnaire-option pi-questionnaire-other">
            <input
              type="radio"
              name={`${namePrefix}-${question.id}`}
              value="__other__"
              checked={isOtherSelected}
              disabled={disabled}
              onChange={() => onAnswer({ id: question.id, value: "", label: "", wasCustom: true })}
            />
            <span>
              <strong>Other</strong>
              <input
                className="modal-input pi-questionnaire-other-input"
                aria-label={`Other answer for ${question.label}`}
                value={isOtherSelected ? (answer?.label ?? "") : ""}
                disabled={disabled || !isOtherSelected}
                onChange={(event) =>
                  onAnswer({
                    id: question.id,
                    value: event.target.value,
                    label: event.target.value,
                    wasCustom: true,
                  })
                }
                onFocus={() => {
                  if (!isOtherSelected) {
                    onAnswer({ id: question.id, value: "", label: "", wasCustom: true });
                  }
                }}
                placeholder="Type something…"
              />
            </span>
          </label>
        ) : null}
      </div>
      {question.allowOther && isOtherSelected && !(answer?.label ?? "").trim() ? (
        <div className="pi-questionnaire-warning" id={otherId}>
          Type a custom answer or choose an option.
        </div>
      ) : null}
    </fieldset>
  );
}
