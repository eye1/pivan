import { useEffect, useRef, type ReactNode } from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { MessageTraceControl } from "./MessageTraceControl";
import { ToolRouteIndicator } from "./ToolRouteIndicator";
import { formatToolResultMeta, getToolDisplayInfo } from "../../../shared/pi";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import {
  questionnaireProtocolInstanceKey,
  type QuestionnaireMessageParts,
} from "../domain/piRpcActivityFeedPlan";
import {
  createEmptyQuestionnaireDraft,
  isConfirmationQuestionnaire,
  parseQuestionnairePayload,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
  type QuestionnairePayload,
} from "../domain/questionnaire";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { PiTextBody, type PiMarkdownLinkHandler } from "./PiMarkdown";
import { AssistantReplySummary } from "./PiMessageActivityEntries";
import { QuestionnaireToolWidget, type QuestionnaireLinkProps } from "./QuestionnaireToolWidget";

export interface ActivityQuestionnaireProps {
  isRunning: boolean;
  coordinatorAnswered?: boolean;
  onSubmitQuestionnaireAnswers?: (message: string) => void;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
}

function questionnaireProtocolSummary(payload: QuestionnairePayload) {
  const isConfirmation = isConfirmationQuestionnaire(payload);
  return {
    label: isConfirmation ? "Confirmation" : "Questionnaire",
    meta: isConfirmation
      ? "confirm or comment"
      : `${payload.questions.length} question${payload.questions.length === 1 ? "" : "s"}`,
  };
}

function QuestionnaireProtocolDetails({
  instanceKey,
  payload,
  summaryControl,
  defaultOpen,
  isRunning,
  coordinatorAnswered,
  onSubmitQuestionnaireAnswers,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  instanceKey: string;
  payload: QuestionnairePayload;
  summaryControl?: ReactNode;
  defaultOpen: boolean;
} & ActivityQuestionnaireProps &
  QuestionnaireLinkProps) {
  const { label, meta } = questionnaireProtocolSummary(payload);
  const draft = questionnaireDrafts?.[instanceKey] ?? createEmptyQuestionnaireDraft();
  const clearedClosedDraftRef = useRef(false);

  useEffect(() => {
    if (defaultOpen) {
      clearedClosedDraftRef.current = false;
      return;
    }
    if (clearedClosedDraftRef.current) return;
    clearedClosedDraftRef.current = true;
    onClearQuestionnaireDraft?.(instanceKey);
  }, [defaultOpen, instanceKey, onClearQuestionnaireDraft]);

  return (
    <LazyActivityDetails
      className="pi-entry-collapsible pi-tool-entry pi-tool-questionnaire"
      summaryClassName="pi-entry-summary pi-tool-summary"
      defaultOpen={defaultOpen}
      lazy={!defaultOpen}
      onOpenChange={(open) => {
        if (!open) onClearQuestionnaireDraft?.(instanceKey);
      }}
      summary={
        <>
          <span className="pi-tool-icon">❔</span>
          <strong>{label}</strong>
          <span className="pi-tool-meta">
            {coordinatorAnswered ? "Answered by coordinator" : meta}
          </span>
          {summaryControl}
        </>
      }
    >
      <div className="pi-entry-body pi-tool-body">
        {coordinatorAnswered ? (
          <span>See the attributed decision in this conversation.</span>
        ) : (
          <QuestionnaireToolWidget
            input={payload}
            disabled={isRunning}
            showHeader={false}
            onSubmitAnswers={onSubmitQuestionnaireAnswers}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
            draft={onQuestionnaireDraftChange ? draft : undefined}
            onDraftChange={
              onQuestionnaireDraftChange
                ? (nextDraft) => onQuestionnaireDraftChange(instanceKey, nextDraft)
                : undefined
            }
          />
        )}
      </div>
    </LazyActivityDetails>
  );
}

export function QuestionnaireToolPairEntry({
  tu,
  tr,
  collapseQuestionnaire,
  instanceKey,
  isRunning,
  coordinatorAnswered,
  onInspectTool,
  onSubmitQuestionnaireAnswers,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  tu: Extract<PiRpcActivityEntry, { type: "tool-use" }>;
  tr: Extract<PiRpcActivityEntry, { type: "tool-result" }>;
  collapseQuestionnaire: boolean;
  instanceKey: string;
  onInspectTool?: (toolId: string) => void;
} & ActivityQuestionnaireProps &
  QuestionnaireLinkProps) {
  const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
  const resultMeta = tr.resultMeta ?? formatToolResultMeta(tr.content);
  const questionnairePayload = parseQuestionnairePayload(tu.input);
  const { label: questionnaireLabel, meta: questionnaireMeta } = questionnairePayload
    ? questionnaireProtocolSummary(questionnairePayload)
    : { label: "Questionnaire", meta: resultMeta };
  return (
    <LazyActivityDetails
      className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
      summaryClassName="pi-entry-summary pi-tool-summary pi-tool-summary-has-route"
      defaultOpen={!collapseQuestionnaire}
      lazy={collapseQuestionnaire}
      onOpenChange={(open) => {
        if (!open) onClearQuestionnaireDraft?.(instanceKey);
      }}
      summary={
        <>
          <span className="pi-tool-icon">❔</span>
          <strong>{questionnaireLabel}</strong>
          <span className="pi-tool-meta">
            {coordinatorAnswered ? "Answered by coordinator" : questionnaireMeta}
          </span>
          <ToolRouteIndicator
            status={tr.isError ? "error" : "done"}
            onInspect={onInspectTool ? () => onInspectTool(tu.id) : undefined}
          />
        </>
      }
    >
      <div className="pi-entry-body pi-tool-body">
        {coordinatorAnswered ? (
          <span>See the attributed decision in this conversation.</span>
        ) : (
          <QuestionnaireToolWidget
            input={tu.input}
            resultContent={tr.content}
            isError={tr.isError}
            disabled={isRunning}
            showHeader={false}
            onSubmitAnswers={onSubmitQuestionnaireAnswers}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
            draft={
              onQuestionnaireDraftChange
                ? (questionnaireDrafts?.[instanceKey] ?? createEmptyQuestionnaireDraft())
                : undefined
            }
            onDraftChange={
              onQuestionnaireDraftChange
                ? (nextDraft) => onQuestionnaireDraftChange(instanceKey, nextDraft)
                : undefined
            }
          />
        )}
      </div>
    </LazyActivityDetails>
  );
}

export function QuestionnaireProtocolEntry({
  entry,
  index: i,
  protocolParts,
  copyAssistantReply = false,
  collapseQuestionnaire,
  isRunning,
  coordinatorAnswered,
  onInspectMessage,
  onOpenMarkdownLink,
  resolveFileReference,
  onSubmitQuestionnaireAnswers,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "text" }>;
  index: number;
  protocolParts: QuestionnaireMessageParts;
  copyAssistantReply?: boolean;
  collapseQuestionnaire: boolean;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
} & ActivityQuestionnaireProps) {
  const hasNonProtocolText = protocolParts.some(
    (part) => part.type === "text" && part.text.trim().length > 0,
  );
  const questionnaireParts = protocolParts.filter(
    (part): part is { type: "questionnaire"; payload: QuestionnairePayload } =>
      part.type === "questionnaire",
  );
  const questionnaireKeys = protocolParts.flatMap((part, partIndex) =>
    part.type === "questionnaire" ? [questionnaireProtocolInstanceKey(entry, i, partIndex)] : [],
  );
  if (!hasNonProtocolText && questionnaireParts.length === 1) {
    return (
      <QuestionnaireProtocolDetails
        instanceKey={questionnaireKeys[0] ?? questionnaireProtocolInstanceKey(entry, i, 0)}
        payload={questionnaireParts[0].payload}
        summaryControl={<MessageTraceControl entry={entry} onInspect={onInspectMessage} />}
        defaultOpen={!collapseQuestionnaire}
        isRunning={isRunning}
        coordinatorAnswered={coordinatorAnswered}
        onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
        questionnaireDrafts={questionnaireDrafts}
        onQuestionnaireDraftChange={onQuestionnaireDraftChange}
        onClearQuestionnaireDraft={onClearQuestionnaireDraft}
        onOpenMarkdownLink={onOpenMarkdownLink}
        resolveFileReference={resolveFileReference}
      />
    );
  }

  const canCopy =
    hasNonProtocolText && copyAssistantReply && entry.assistantMessage?.finalized !== false;
  return (
    <LazyActivityDetails
      className="pi-entry-collapsible pi-entry-assistant"
      summaryClassName="pi-entry-summary"
      defaultOpen={!collapseQuestionnaire}
      lazy={collapseQuestionnaire}
      onOpenChange={(open) => {
        if (!open) {
          for (const key of questionnaireKeys) onClearQuestionnaireDraft?.(key);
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
              renderMarkdown={canCopy || !collapseQuestionnaire}
              copyCode={canCopy}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
            />
          ) : null;
        }
        return (
          <QuestionnaireProtocolDetails
            key={`questionnaire-${partIndex}`}
            instanceKey={questionnaireProtocolInstanceKey(entry, i, partIndex)}
            payload={part.payload}
            defaultOpen={!collapseQuestionnaire}
            isRunning={isRunning}
            coordinatorAnswered={coordinatorAnswered}
            onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
            questionnaireDrafts={questionnaireDrafts}
            onQuestionnaireDraftChange={onQuestionnaireDraftChange}
            onClearQuestionnaireDraft={onClearQuestionnaireDraft}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
          />
        );
      })}
    </LazyActivityDetails>
  );
}
