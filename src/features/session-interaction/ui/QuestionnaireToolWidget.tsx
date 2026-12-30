import { useId, useMemo, useState } from "react";
import {
  collectQuestionnaireAnswers,
  createEmptyQuestionnaireDraft,
  formatQuestionnaireAnswers,
  isConfirmationQuestionnaire,
  isQuestionnaireQuestionAnswered,
  parseQuestionnairePayload,
  type QuestionnaireAnswer,
  type QuestionnaireDraft,
  type QuestionnairePayload,
} from "../domain/questionnaire";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { PiInlineText, type PiMarkdownLinkHandler } from "./PiMarkdown";

export type QuestionnaireLinkProps = {
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
};

function QuestionnairePrompt({
  text,
  linkProps,
}: {
  text: string;
  linkProps: QuestionnaireLinkProps;
}) {
  return (
    <div className="pi-questionnaire-prompt">
      <PiInlineText
        text={text}
        onOpenMarkdownLink={linkProps.onOpenMarkdownLink}
        resolveFileReference={linkProps.resolveFileReference}
      />
    </div>
  );
}

function QuestionnaireOptionDescription({
  text,
  linkProps,
}: {
  text: string;
  linkProps: QuestionnaireLinkProps;
}) {
  return (
    <small>
      <PiInlineText
        text={text}
        onOpenMarkdownLink={linkProps.onOpenMarkdownLink}
        resolveFileReference={linkProps.resolveFileReference}
      />
    </small>
  );
}

export function QuestionnaireToolWidget({
  input,
  disabled = false,
  isRunning = false,
  submission,
  showHeader = true,
  onSubmitAnswers,
  draft,
  onDraftChange,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  input: unknown;
  resultContent?: string;
  isError?: boolean;
  disabled?: boolean;
  isRunning?: boolean;
  submission?: "queued" | "sent";
  showHeader?: boolean;
  onSubmitAnswers?: (message: string) => void;
  draft?: QuestionnaireDraft;
  onDraftChange?: (draft: QuestionnaireDraft) => void;
} & QuestionnaireLinkProps) {
  const payload = useMemo(() => parseQuestionnairePayload(input), [input]);
  const widgetId = useId();
  const [localDraft, setLocalDraft] = useState<QuestionnaireDraft>(() =>
    createEmptyQuestionnaireDraft(),
  );
  const isControlled = draft !== undefined && onDraftChange !== undefined;
  const activeDraft = isControlled ? draft : localDraft;
  const answers = activeDraft.answersByQuestionId;
  const multiAnswers = activeDraft.multiAnswersByQuestionId ?? {};
  const locked = Boolean(submission) || disabled;
  const confirmationComment = activeDraft.confirmationComment;

  function updateDraft(updater: (current: QuestionnaireDraft) => QuestionnaireDraft) {
    const next = updater(activeDraft);
    if (isControlled) onDraftChange(next);
    else setLocalDraft(next);
  }

  if (!payload) {
    return <pre className="pi-entry-pre">{JSON.stringify(input, null, 2)}</pre>;
  }

  const parsedPayload = payload;
  const isConfirmation = isConfirmationQuestionnaire(parsedPayload);
  const allAnswered = parsedPayload.questions.every((question) =>
    isQuestionnaireQuestionAnswered(question, activeDraft),
  );
  const canSubmit = Boolean(onSubmitAnswers) && allAnswered && !locked;
  const canSubmitConfirmation = Boolean(onSubmitAnswers) && !locked && !isRunning;
  const canSubmitComment = canSubmitConfirmation && Boolean(confirmationComment.trim());

  function submit() {
    if (!canSubmit) return;
    const message = formatQuestionnaireAnswers(
      parsedPayload,
      collectQuestionnaireAnswers(activeDraft),
      activeDraft.generalComment,
    );
    onSubmitAnswers?.(message);
  }

  function submitConfirmation() {
    if (!canSubmitConfirmation || !isConfirmationQuestionnaire(parsedPayload)) return;
    onSubmitAnswers?.(parsedPayload.confirmation.confirmMessage);
  }

  function submitComment() {
    const comment = confirmationComment.trim();
    if (!canSubmitComment || !comment) return;
    onSubmitAnswers?.(comment);
  }

  function updateAnswer(answer: QuestionnaireAnswer, otherText?: string) {
    updateDraft((current) => ({
      ...current,
      answersByQuestionId: {
        ...current.answersByQuestionId,
        [answer.id]: answer,
      },
      otherTextByQuestionId:
        otherText === undefined
          ? current.otherTextByQuestionId
          : {
              ...current.otherTextByQuestionId,
              [answer.id]: otherText,
            },
    }));
  }

  function updateMultiAnswers(
    questionId: string,
    selections: QuestionnaireAnswer[],
    otherText?: string,
  ) {
    updateDraft((current) => {
      const { [questionId]: _previous, ...others } = current.multiAnswersByQuestionId ?? {};
      return {
        ...current,
        multiAnswersByQuestionId:
          selections.length > 0 ? { ...others, [questionId]: selections } : others,
        otherTextByQuestionId:
          otherText === undefined
            ? current.otherTextByQuestionId
            : { ...current.otherTextByQuestionId, [questionId]: otherText },
      };
    });
  }

  function updateConfirmationComment(comment: string) {
    updateDraft((current) => ({ ...current, confirmationComment: comment }));
  }

  const linkProps: QuestionnaireLinkProps = { onOpenMarkdownLink, resolveFileReference };
  const questionCount = `${parsedPayload.questions.length} question${parsedPayload.questions.length === 1 ? "" : "s"}`;
  const widgetLabel = isConfirmation ? "Confirmation" : "Questionnaire";

  return (
    <div className="pi-questionnaire-widget" aria-label={widgetLabel}>
      {showHeader ? (
        <div className="pi-questionnaire-header">
          <strong className={parsedPayload.title ? "pi-questionnaire-title" : undefined}>
            {parsedPayload.title ?? widgetLabel}
          </strong>
          <span className="pi-tool-meta">
            {isConfirmation ? "confirm or comment" : questionCount}
          </span>
        </div>
      ) : null}
      {isConfirmation ? (
        <QuestionnaireConfirmationView
          payload={parsedPayload}
          linkProps={linkProps}
          comment={confirmationComment}
          disabled={locked || isRunning}
          submitted={submission === "sent"}
          submitDisabled={!canSubmitConfirmation}
          commentSubmitDisabled={!canSubmitComment}
          onCommentChange={updateConfirmationComment}
          onConfirm={() => submitConfirmation()}
          onSubmitComment={() => submitComment()}
        />
      ) : (
        <>
          <QuestionnaireQuestionList
            payload={parsedPayload}
            linkProps={linkProps}
            answers={answers}
            multiAnswers={multiAnswers}
            otherTextByQuestionId={activeDraft.otherTextByQuestionId}
            disabled={locked}
            onAnswer={updateAnswer}
            onMultiAnswers={updateMultiAnswers}
            namePrefix={`${widgetId}-inline`}
          />
          <label className="pi-questionnaire-comment-label">
            <span>Additional comments (optional)</span>
            <textarea
              className="modal-input pi-questionnaire-comment-input"
              value={activeDraft.generalComment ?? ""}
              disabled={locked}
              rows={3}
              autoCorrect="off"
              autoCapitalize="off"
              spellCheck={false}
              onChange={(event) =>
                updateDraft((current) => ({ ...current, generalComment: event.target.value }))
              }
            />
          </label>
        </>
      )}
      <div className="pi-questionnaire-actions">
        {isConfirmation ? null : submission === "queued" ? (
          <span className="compact-button" role="status">
            Answers queued
          </span>
        ) : (
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            disabled={!canSubmit}
            onClick={() => submit()}
          >
            {submission === "sent"
              ? "Answers sent"
              : isRunning
                ? "Queue answers to Pi"
                : "Send answers to Pi"}
          </button>
        )}
        {!isConfirmation && !locked && !allAnswered ? (
          <span className="pi-tool-meta">Answer all questions to continue.</span>
        ) : null}
        {isConfirmation && submission === "sent" ? (
          <span className="pi-tool-meta">Response sent</span>
        ) : null}
      </div>
    </div>
  );
}

function QuestionnaireConfirmationView({
  payload,
  linkProps,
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
  linkProps: QuestionnaireLinkProps;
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
        <QuestionnairePrompt text={question.prompt} linkProps={linkProps} />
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
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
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
  multiAnswers,
  otherTextByQuestionId,
  disabled,
  onAnswer,
  onMultiAnswers,
  namePrefix,
  linkProps,
}: {
  payload: QuestionnairePayload;
  answers: Record<string, QuestionnaireAnswer>;
  multiAnswers: Record<string, QuestionnaireAnswer[]>;
  otherTextByQuestionId: Record<string, string>;
  disabled?: boolean;
  onAnswer: (answer: QuestionnaireAnswer, otherText?: string) => void;
  onMultiAnswers: (
    questionId: string,
    selections: QuestionnaireAnswer[],
    otherText?: string,
  ) => void;
  namePrefix: string;
  linkProps: QuestionnaireLinkProps;
}) {
  return (
    <div className="pi-questionnaire-questions">
      {payload.questions.map((question, questionIndex) =>
        question.multiSelect ? (
          <QuestionnaireMultiQuestionView
            key={question.id}
            payload={payload}
            questionIndex={questionIndex}
            selections={multiAnswers[question.id] ?? []}
            otherText={otherTextByQuestionId[question.id] ?? ""}
            disabled={disabled}
            onChange={onMultiAnswers}
            linkProps={linkProps}
          />
        ) : (
          <QuestionnaireQuestionView
            key={question.id}
            payload={payload}
            questionIndex={questionIndex}
            answer={answers[question.id]}
            otherText={otherTextByQuestionId[question.id] ?? ""}
            disabled={disabled}
            onAnswer={onAnswer}
            namePrefix={namePrefix}
            linkProps={linkProps}
          />
        ),
      )}
    </div>
  );
}

function QuestionnaireQuestionView({
  payload,
  questionIndex,
  answer,
  otherText,
  disabled,
  onAnswer,
  namePrefix,
  linkProps,
}: {
  payload: QuestionnairePayload;
  questionIndex: number;
  answer?: QuestionnaireAnswer;
  otherText: string;
  disabled?: boolean;
  onAnswer: (answer: QuestionnaireAnswer, otherText?: string) => void;
  namePrefix: string;
  linkProps: QuestionnaireLinkProps;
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
      <QuestionnairePrompt text={question.prompt} linkProps={linkProps} />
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
              {option.description ? (
                <QuestionnaireOptionDescription text={option.description} linkProps={linkProps} />
              ) : null}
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
              onChange={() =>
                onAnswer(
                  { id: question.id, value: otherText, label: otherText, wasCustom: true },
                  otherText,
                )
              }
            />
            <span>
              <strong>Other</strong>
              <input
                className="modal-input pi-questionnaire-other-input"
                aria-label={`Other answer for ${question.label}`}
                value={isOtherSelected ? (answer?.label ?? "") : otherText}
                disabled={disabled || !isOtherSelected}
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(event) =>
                  onAnswer(
                    {
                      id: question.id,
                      value: event.target.value,
                      label: event.target.value,
                      wasCustom: true,
                    },
                    event.target.value,
                  )
                }
                onFocus={() => {
                  if (!isOtherSelected) {
                    onAnswer(
                      { id: question.id, value: otherText, label: otherText, wasCustom: true },
                      otherText,
                    );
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

function QuestionnaireMultiQuestionView({
  payload,
  questionIndex,
  selections,
  otherText,
  disabled,
  onChange,
  linkProps,
}: {
  payload: QuestionnairePayload;
  questionIndex: number;
  selections: QuestionnaireAnswer[];
  otherText: string;
  disabled?: boolean;
  onChange: (questionId: string, selections: QuestionnaireAnswer[], otherText?: string) => void;
  linkProps: QuestionnaireLinkProps;
}) {
  const question = payload.questions[questionIndex];
  const otherId = `${question.id}::__other__`;
  const otherSelection = selections.find((selection) => selection.wasCustom);
  const isOtherSelected = Boolean(otherSelection);
  const listedSelections = selections.filter((selection) => !selection.wasCustom);

  function customSelection(text: string): QuestionnaireAnswer {
    return { id: question.id, value: text, label: text, wasCustom: true };
  }

  function toggleListed(option: { value: string; label: string }, checked: boolean) {
    const rest = selections.filter(
      (selection) => selection.wasCustom || selection.value !== option.value,
    );
    onChange(
      question.id,
      checked
        ? [...rest, { id: question.id, value: option.value, label: option.label, wasCustom: false }]
        : rest,
    );
  }

  function toggleOther(checked: boolean) {
    onChange(
      question.id,
      checked ? [...listedSelections, customSelection(otherText)] : listedSelections,
      otherText,
    );
  }

  function editOther(text: string) {
    onChange(question.id, [...listedSelections, customSelection(text)], text);
  }

  return (
    <fieldset className="pi-questionnaire-question">
      <legend>
        <span className="pi-questionnaire-label">{question.label}</span>
        <span className="pi-tool-meta">
          {questionIndex + 1}/{payload.questions.length} · Select all that apply
        </span>
      </legend>
      <QuestionnairePrompt text={question.prompt} linkProps={linkProps} />
      <div className="pi-questionnaire-options">
        {question.options.map((option) => (
          <label key={option.value} className="pi-questionnaire-option">
            <input
              type="checkbox"
              value={option.value}
              checked={listedSelections.some((selection) => selection.value === option.value)}
              disabled={disabled}
              onChange={(event) => toggleListed(option, event.target.checked)}
            />
            <span>
              <strong>{option.label}</strong>
              {option.description ? (
                <QuestionnaireOptionDescription text={option.description} linkProps={linkProps} />
              ) : null}
            </span>
          </label>
        ))}
        {question.allowOther ? (
          <label className="pi-questionnaire-option pi-questionnaire-other">
            <input
              type="checkbox"
              value="__other__"
              checked={isOtherSelected}
              disabled={disabled}
              onChange={(event) => toggleOther(event.target.checked)}
            />
            <span>
              <strong>Other</strong>
              <input
                className="modal-input pi-questionnaire-other-input"
                aria-label={`Other answer for ${question.label}`}
                value={isOtherSelected ? (otherSelection?.label ?? "") : otherText}
                disabled={disabled || !isOtherSelected}
                autoCorrect="off"
                autoCapitalize="off"
                spellCheck={false}
                onChange={(event) => editOther(event.target.value)}
                placeholder="Type something…"
              />
            </span>
          </label>
        ) : null}
      </div>
      {question.allowOther && isOtherSelected && !(otherSelection?.label ?? "").trim() ? (
        <div className="pi-questionnaire-warning" id={otherId}>
          Type a custom answer or clear Other.
        </div>
      ) : null}
    </fieldset>
  );
}
