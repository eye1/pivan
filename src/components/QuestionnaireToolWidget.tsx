import { useId, useMemo, useState } from "react";
import {
  formatQuestionnaireAnswers,
  isConfirmationQuestionnaire,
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
  const [confirmationComment, setConfirmationComment] = useState("");

  if (!payload) {
    return <pre className="pi-entry-pre">{JSON.stringify(input, null, 2)}</pre>;
  }

  const parsedPayload = payload;
  const isConfirmation = isConfirmationQuestionnaire(parsedPayload);
  const allAnswered = parsedPayload.questions.every((question) => {
    const answer = answers[question.id];
    return Boolean(answer && (!answer.wasCustom || answer.label.trim()));
  });
  const canSubmit = Boolean(onSubmitAnswers) && allAnswered && !submitted && !disabled;
  const canSubmitConfirmation = Boolean(onSubmitAnswers) && !submitted && !disabled;
  const canSubmitComment = canSubmitConfirmation && Boolean(confirmationComment.trim());

  function submit({ closeDialog = false }: { closeDialog?: boolean } = {}) {
    if (!canSubmit) return;
    onSubmitAnswers?.(formatQuestionnaireAnswers(parsedPayload, Object.values(answers)));
    setSubmitted(true);
    if (closeDialog) setDialogOpen(false);
  }

  function submitConfirmation({ closeDialog = false }: { closeDialog?: boolean } = {}) {
    if (!canSubmitConfirmation || !isConfirmationQuestionnaire(parsedPayload)) return;
    onSubmitAnswers?.(parsedPayload.confirmation.confirmMessage);
    setSubmitted(true);
    if (closeDialog) setDialogOpen(false);
  }

  function submitComment({ closeDialog = false }: { closeDialog?: boolean } = {}) {
    const comment = confirmationComment.trim();
    if (!canSubmitComment || !comment) return;
    onSubmitAnswers?.(comment);
    setSubmitted(true);
    if (closeDialog) setDialogOpen(false);
  }

  function updateAnswer(answer: QuestionnaireAnswer) {
    setAnswers((current) => ({
      ...current,
      [answer.id]: answer,
    }));
  }

  const questionCount = `${parsedPayload.questions.length} question${parsedPayload.questions.length === 1 ? "" : "s"}`;
  const dialogTitle = parsedPayload.title ?? (isConfirmation ? "Confirmation" : "Questionnaire");
  const widgetLabel = isConfirmation ? "Confirmation" : "Questionnaire";

  return (
    <div className="pi-questionnaire-widget" aria-label={widgetLabel}>
      {showHeader ? (
        <div className="pi-questionnaire-header">
          <strong>{widgetLabel}</strong>
          <span className="pi-tool-meta">
            {isConfirmation ? "confirm or comment" : questionCount}
          </span>
        </div>
      ) : null}
      {isConfirmation ? (
        <QuestionnaireConfirmationView
          payload={parsedPayload}
          comment={confirmationComment}
          disabled={submitted || disabled}
          submitted={submitted}
          submitDisabled={!canSubmitConfirmation}
          commentSubmitDisabled={!canSubmitComment}
          onCommentChange={setConfirmationComment}
          onConfirm={() => submitConfirmation()}
          onSubmitComment={() => submitComment()}
        />
      ) : (
        <QuestionnaireQuestionList
          payload={parsedPayload}
          answers={answers}
          disabled={submitted || disabled}
          onAnswer={updateAnswer}
          namePrefix={`${widgetId}-inline`}
        />
      )}
      <div className="pi-questionnaire-actions">
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={submitted}
          onClick={() => setDialogOpen(true)}
        >
          Open in dialog
        </button>
        {isConfirmation ? null : (
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            disabled={!canSubmit}
            onClick={() => submit()}
          >
            {submitted ? "Answers sent" : "Send answers to Pi"}
          </button>
        )}
        {!isConfirmation && !allAnswered ? (
          <span className="pi-tool-meta">Answer all questions to continue.</span>
        ) : null}
        {isConfirmation && submitted ? <span className="pi-tool-meta">Response sent</span> : null}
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
                <div className="modal-help-text">
                  {isConfirmation
                    ? "Confirm the final draft or send a comment instead."
                    : questionCount}
                </div>
              </div>
            </div>
            {isConfirmation ? (
              <QuestionnaireConfirmationView
                payload={parsedPayload}
                comment={confirmationComment}
                disabled={submitted || disabled}
                submitted={submitted}
                submitDisabled={!canSubmitConfirmation}
                commentSubmitDisabled={!canSubmitComment}
                onCommentChange={setConfirmationComment}
                onConfirm={() => submitConfirmation({ closeDialog: true })}
                onSubmitComment={() => submitComment({ closeDialog: true })}
              />
            ) : (
              <QuestionnaireQuestionList
                payload={parsedPayload}
                answers={answers}
                disabled={submitted || disabled}
                onAnswer={updateAnswer}
                namePrefix={`${widgetId}-dialog`}
              />
            )}
            <div className="pi-questionnaire-actions pi-questionnaire-dialog-actions modal-actions">
              {!isConfirmation && !allAnswered ? (
                <span className="pi-tool-meta modal-actions-meta">
                  Answer all questions to continue.
                </span>
              ) : null}
              {isConfirmation && submitted ? (
                <span className="pi-tool-meta modal-actions-meta">Response sent</span>
              ) : null}
              <button
                type="button"
                className="secondary-button compact-button"
                onClick={() => setDialogOpen(false)}
              >
                Close
              </button>
              {!isConfirmation ? (
                <button
                  type="button"
                  className="secondary-button compact-button active-toggle"
                  disabled={!canSubmit}
                  onClick={() => submit({ closeDialog: true })}
                >
                  {submitted ? "Answers sent" : "Send answers to Pi"}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function QuestionnaireConfirmationView({
  payload,
  comment,
  disabled,
  submitted,
  submitDisabled,
  commentSubmitDisabled,
  onCommentChange,
  onConfirm,
  onSubmitComment,
}: {
  payload: QuestionnairePayload & {
    confirmation: NonNullable<QuestionnairePayload["confirmation"]>;
  };
  comment: string;
  disabled?: boolean;
  submitted: boolean;
  submitDisabled: boolean;
  commentSubmitDisabled: boolean;
  onCommentChange: (comment: string) => void;
  onConfirm: () => void;
  onSubmitComment: () => void;
}) {
  const question = payload.questions[0];
  return (
    <div className="pi-questionnaire-confirmation">
      <div className="pi-questionnaire-confirmation-copy">
        <div className="pi-questionnaire-label">{question.label}</div>
        <div className="pi-questionnaire-prompt">{question.prompt}</div>
      </div>
      <div className="pi-questionnaire-actions pi-questionnaire-confirmation-actions">
        <button
          type="button"
          className="secondary-button compact-button active-toggle"
          disabled={submitDisabled}
          onClick={onConfirm}
        >
          {submitted ? "Response sent" : payload.confirmation.confirmLabel}
        </button>
        <span className="pi-tool-meta">Sends: {payload.confirmation.confirmMessage}</span>
      </div>
      <label className="pi-questionnaire-comment-label">
        <span>{payload.confirmation.commentLabel}</span>
        <textarea
          className="modal-input pi-questionnaire-comment-input"
          value={comment}
          disabled={disabled}
          rows={3}
          onChange={(event) => onCommentChange(event.target.value)}
          placeholder={payload.confirmation.commentPlaceholder}
        />
      </label>
      <div className="pi-questionnaire-actions">
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={commentSubmitDisabled}
          onClick={onSubmitComment}
        >
          Send comment to Pi
        </button>
        <span className="pi-tool-meta">Comment does not confirm.</span>
      </div>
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
