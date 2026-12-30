import type { ReactNode, Ref } from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { formatToolResultMeta, getToolDisplayInfo } from "../../../shared/pi";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { hideAnsweredMarks } from "../../../shared/piAnsweredMark";
import {
  interactionProtocolKey,
  settledAnswerLabel,
  type AnswerSource,
} from "../domain/openQuestionnaire";
import {
  createEmptyQuestionnaireDraft,
  parseQuestionnairePayload,
  type InteractionMessagePart,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
  type QuestionnairePayload,
} from "../domain/questionnaire";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { MessageTraceControl } from "./MessageTraceControl";
import { PiTextBody } from "./PiMarkdown";
import { AssistantReplySummary } from "./PiMessageActivityEntries";
import { QuestionnaireToolWidget, type QuestionnaireLinkProps } from "./QuestionnaireToolWidget";
import { ToolRouteIndicator } from "./ToolRouteIndicator";

export interface ActivityQuestionnaireProps extends QuestionnaireLinkProps {
  isRunning: boolean;
  openQuestionnaireKey?: string;
  openQuestionnaireRef?: Ref<HTMLDetailsElement>;
  answersByKey?: ReadonlyMap<string, AnswerSource>;
  queuedQuestionnaireKey?: string;
  onSubmitQuestionnaireAnswers?: (
    message: string,
    instanceKey: string,
    confirmation: boolean,
  ) => boolean;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
}

export interface ActivityQuickReplyProps {
  openRepliesKey?: string;
  openRepliesRef?: Ref<HTMLDivElement>;
  onQuickReply?: (label: string, key: string) => boolean;
}

function questionnaireSummary(payload: QuestionnairePayload | null, fallback = "") {
  if (payload?.confirmation) {
    return { label: payload.title ?? "Confirmation", meta: "confirm or comment" };
  }
  const count = payload?.questions.length;
  return {
    label: payload?.title ?? "Questionnaire",
    meta: count === undefined ? fallback : `${count} question${count === 1 ? "" : "s"}`,
  };
}

function QuestionnaireBody({
  instanceKey,
  input,
  payload,
  isRunning,
  answersByKey,
  queuedQuestionnaireKey,
  onSubmitQuestionnaireAnswers,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  instanceKey: string;
  input: unknown;
  payload: QuestionnairePayload | null;
} & ActivityQuestionnaireProps) {
  const answerSource = answersByKey?.get(instanceKey);
  const submission =
    answerSource === "operator"
      ? "sent"
      : queuedQuestionnaireKey === instanceKey
        ? "queued"
        : undefined;
  return (
    <div className="pi-entry-body pi-tool-body">
      {answerSource === "chat" ? (
        <>
          <span>See your reply in this conversation.</span>
          <ul>
            {payload?.questions.map((question) => (
              <li key={question.id}>{question.prompt}</li>
            ))}
          </ul>
        </>
      ) : settledAnswerLabel(answerSource) ? (
        <span>See the attributed decision in this conversation.</span>
      ) : (
        <QuestionnaireToolWidget
          input={input}
          isRunning={isRunning}
          submission={submission}
          showHeader={false}
          onSubmitAnswers={
            onSubmitQuestionnaireAnswers &&
            ((message) =>
              onSubmitQuestionnaireAnswers(message, instanceKey, Boolean(payload?.confirmation)))
          }
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
          draft={
            onQuestionnaireDraftChange
              ? (questionnaireDrafts?.[instanceKey] ?? createEmptyQuestionnaireDraft())
              : undefined
          }
          onDraftChange={
            onQuestionnaireDraftChange
              ? (draft) => onQuestionnaireDraftChange(instanceKey, draft)
              : undefined
          }
        />
      )}
    </div>
  );
}

function QuestionnaireProtocolDetails({
  instanceKey,
  payload,
  summaryControl,
  defaultOpen,
  ...formProps
}: {
  instanceKey: string;
  payload: QuestionnairePayload;
  summaryControl?: ReactNode;
  defaultOpen: boolean;
} & ActivityQuestionnaireProps) {
  const { label, meta } = questionnaireSummary(payload);
  const active = instanceKey === formProps.openQuestionnaireKey;
  return (
    <LazyActivityDetails
      className="pi-entry-collapsible pi-tool-entry pi-tool-questionnaire"
      detailsRef={active ? formProps.openQuestionnaireRef : undefined}
      summaryClassName="pi-entry-summary pi-tool-summary"
      defaultOpen={defaultOpen}
      lazy={!defaultOpen}
      onOpenChange={(open) => {
        if (!open && !active) formProps.onClearQuestionnaireDraft?.(instanceKey);
      }}
      summary={
        <>
          <span className="pi-tool-icon">❔</span>
          <strong className={payload.title ? "pi-questionnaire-title" : undefined}>{label}</strong>
          <span className="pi-tool-meta">
            {settledAnswerLabel(formProps.answersByKey?.get(instanceKey)) ?? meta}
          </span>
          {summaryControl}
        </>
      }
    >
      <QuestionnaireBody
        {...formProps}
        instanceKey={instanceKey}
        input={payload}
        payload={payload}
      />
    </LazyActivityDetails>
  );
}

export function QuestionnaireToolPairEntry({
  tu,
  tr,
  collapseQuestionnaire,
  instanceKey,
  onInspectTool,
  ...formProps
}: {
  tu: Extract<PiRpcActivityEntry, { type: "tool-use" }>;
  tr: Extract<PiRpcActivityEntry, { type: "tool-result" }>;
  collapseQuestionnaire: boolean;
  instanceKey: string;
  onInspectTool?: (toolId: string) => void;
} & ActivityQuestionnaireProps) {
  const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
  const payload = parseQuestionnairePayload(tu.input);
  const { label, meta } = questionnaireSummary(
    payload,
    tr.resultMeta ?? formatToolResultMeta(tr.content),
  );
  const active = instanceKey === formProps.openQuestionnaireKey;
  return (
    <LazyActivityDetails
      className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
      detailsRef={active ? formProps.openQuestionnaireRef : undefined}
      summaryClassName="pi-entry-summary pi-tool-summary pi-tool-summary-has-route"
      defaultOpen={!collapseQuestionnaire}
      lazy={collapseQuestionnaire}
      onOpenChange={(open) => {
        if (!open && !active) formProps.onClearQuestionnaireDraft?.(instanceKey);
      }}
      summary={
        <>
          <span className="pi-tool-icon">❔</span>
          <strong className={payload?.title ? "pi-questionnaire-title" : undefined}>{label}</strong>
          <span className="pi-tool-meta">
            {settledAnswerLabel(formProps.answersByKey?.get(instanceKey)) ?? meta}
          </span>
          <ToolRouteIndicator
            status={tr.isError ? "error" : "done"}
            onInspect={onInspectTool ? () => onInspectTool(tu.id) : undefined}
          />
        </>
      }
    >
      <QuestionnaireBody
        {...formProps}
        instanceKey={instanceKey}
        input={tu.input}
        payload={payload}
      />
    </LazyActivityDetails>
  );
}

export function InteractionProtocolEntry({
  entry: saved,
  index,
  protocolParts,
  copyAssistantReply = false,
  collapsed,
  recent,
  repliesActive,
  openRepliesKey,
  openRepliesRef,
  onQuickReply,
  onInspectMessage,
  ...formProps
}: {
  entry: Extract<PiRpcActivityEntry, { type: "text" }>;
  index: number;
  protocolParts: InteractionMessagePart[];
  copyAssistantReply?: boolean;
  collapsed: boolean;
  recent: boolean;
  repliesActive: boolean;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
} & ActivityQuestionnaireProps &
  ActivityQuickReplyProps) {
  const entry = { ...saved, delta: hideAnsweredMarks(saved.delta) };
  const hasNonProtocolText = protocolParts.some(
    (part) => part.type === "text" && part.text.trim().length > 0,
  );
  const forms = protocolParts.flatMap((part, partIndex) =>
    part.type === "questionnaire"
      ? [{ key: interactionProtocolKey(entry, index, partIndex), payload: part.payload }]
      : [],
  );
  if (
    !hasNonProtocolText &&
    forms.length === 1 &&
    !protocolParts.some((part) => part.type === "replies")
  ) {
    const { key, payload } = forms[0];
    return (
      <QuestionnaireProtocolDetails
        {...formProps}
        instanceKey={key}
        payload={payload}
        summaryControl={<MessageTraceControl entry={entry} onInspect={onInspectMessage} />}
        defaultOpen={!collapsed && !settledAnswerLabel(formProps.answersByKey?.get(key))}
      />
    );
  }

  const canCopy =
    hasNonProtocolText && copyAssistantReply && entry.assistantMessage?.finalized !== false;
  return (
    <LazyActivityDetails
      className="pi-entry-collapsible pi-entry-assistant"
      summaryClassName="pi-entry-summary"
      defaultOpen={!collapsed}
      lazy={collapsed}
      onOpenChange={(open) => {
        if (!open) {
          for (const { key } of forms) {
            if (key !== formProps.openQuestionnaireKey) formProps.onClearQuestionnaireDraft?.(key);
          }
        }
      }}
      summary={
        <AssistantReplySummary
          entry={entry}
          onInspectMessage={onInspectMessage}
          canCopy={canCopy}
        />
      }
    >
      {protocolParts.map((part, partIndex) => {
        if (part.type === "text") {
          const visibleText = part.text.trim();
          return visibleText ? (
            <PiTextBody
              key={`text-${partIndex}`}
              text={canCopy ? part.text : visibleText}
              taskHandoff
              renderMarkdown={canCopy || !collapsed}
              copyCode={canCopy}
              onOpenMarkdownLink={formProps.onOpenMarkdownLink}
              resolveFileReference={formProps.resolveFileReference}
            />
          ) : null;
        }
        const key = interactionProtocolKey(entry, index, partIndex);
        if (part.type === "replies") {
          return (
            <div
              className="pi-quick-replies"
              key={key}
              ref={key === openRepliesKey ? openRepliesRef : undefined}
            >
              {part.labels.map((label, labelIndex) => (
                <button
                  key={labelIndex}
                  type="button"
                  disabled={!repliesActive || !onQuickReply}
                  onClick={() => onQuickReply?.(label, key)}
                >
                  {label}
                </button>
              ))}
            </div>
          );
        }
        return (
          <QuestionnaireProtocolDetails
            {...formProps}
            key={key}
            instanceKey={key}
            payload={part.payload}
            defaultOpen={
              key === formProps.openQuestionnaireKey ||
              (recent && !settledAnswerLabel(formProps.answersByKey?.get(key)))
            }
          />
        );
      })}
    </LazyActivityDetails>
  );
}
