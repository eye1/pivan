import { useMemo, useState } from "react";
import {
  formatQuestionnaireAnswers,
  parseQuestionnairePayload,
  type QuestionnaireAnswer,
  type QuestionnairePayload,
} from "../lib/questionnaire";

export function QuestionnaireToolWidget({
  input,
  resultContent,
  isError,
  disabled = false,
  onSubmitAnswers,
}: {
  input: unknown;
  resultContent?: string;
  isError?: boolean;
  disabled?: boolean;
  onSubmitAnswers?: (message: string) => void;
}) {
  const payload = useMemo(() => parseQuestionnairePayload(input), [input]);
  const [answers, setAnswers] = useState<Record<string, QuestionnaireAnswer>>({});
  const [submitted, setSubmitted] = useState(false);

  if (!payload) {
    return <pre className="pi-entry-pre">{JSON.stringify(input, null, 2)}</pre>;
  }

  const allAnswered = payload.questions.every((question) => {
    const answer = answers[question.id];
    return Boolean(answer && (!answer.wasCustom || answer.label.trim()));
  });
  const canSubmit = Boolean(onSubmitAnswers) && allAnswered && !submitted && !disabled;

  function submit() {
    if (!canSubmit || !payload) return;
    onSubmitAnswers?.(formatQuestionnaireAnswers(payload, Object.values(answers)));
    setSubmitted(true);
  }

  return (
    <div className="pi-questionnaire-widget" aria-label="Questionnaire">
      <div className="pi-questionnaire-header">
        <strong>Questionnaire</strong>
        <span className="pi-tool-meta">
          {payload.questions.length} question{payload.questions.length === 1 ? "" : "s"}
        </span>
      </div>
      {isError && resultContent ? (
        <div className="pi-questionnaire-warning">
          Tool UI failed in RPC mode; answer here and RepoHub will send the responses as a normal Pi
          message. Error: {resultContent}
        </div>
      ) : null}
      <div className="pi-questionnaire-questions">
        {payload.questions.map((question, questionIndex) => (
          <QuestionnaireQuestionView
            key={question.id}
            payload={payload}
            questionIndex={questionIndex}
            answer={answers[question.id]}
            disabled={submitted || disabled}
            onAnswer={(answer) =>
              setAnswers((current) => ({
                ...current,
                [question.id]: answer,
              }))
            }
          />
        ))}
      </div>
      <div className="pi-questionnaire-actions">
        <button
          type="button"
          className="secondary-button compact-button active-toggle"
          disabled={!canSubmit}
          onClick={submit}
        >
          {submitted ? "Answers sent" : "Send answers to Pi"}
        </button>
        {!allAnswered ? (
          <span className="pi-tool-meta">Answer all questions to continue.</span>
        ) : null}
      </div>
    </div>
  );
}

function QuestionnaireQuestionView({
  payload,
  questionIndex,
  answer,
  disabled,
  onAnswer,
}: {
  payload: QuestionnairePayload;
  questionIndex: number;
  answer?: QuestionnaireAnswer;
  disabled?: boolean;
  onAnswer: (answer: QuestionnaireAnswer) => void;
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
              name={question.id}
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
              name={question.id}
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
