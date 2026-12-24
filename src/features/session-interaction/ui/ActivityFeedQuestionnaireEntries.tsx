import type { ReactNode, Ref } from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { formatToolResultMeta, getToolDisplayInfo } from "../../../shared/pi";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import {
  questionnaireProtocolInstanceKey,
  type QuestionnaireMessageParts,
} from "../domain/openQuestionnaire";
import {
  createEmptyQuestionnaireDraft,
  parseQuestionnairePayload,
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
  answersByKey?: ReadonlyMap<string, "operator" | "coordinator">;
  sentQuestionnaires?: ReadonlySet<string>;
  onQuestionnaireSent?: (instanceKey: string) => void;
  onSubmitQuestionnaireAnswers?: (message: string, confirmation?: boolean) => boolean;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
}

function questionnaireSummary(payload: QuestionnairePayload | null, fallback = "") {
  if (payload?.confirmation) return { label: "Confirmation", meta: "confirm or comment" };
  const count = payload?.questions.length;
  return {
    label: "Questionnaire",
    meta: count === undefined ? fallback : `${count} question${count === 1 ? "" : "s"}`,
  };
}

function QuestionnaireBody({
  instanceKey,
  input,
  payload,
  isRunning,
  answersByKey,
  sentQuestionnaires,
  onQuestionnaireSent,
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
  function submit(message: string) {
    const accepted = payload?.confirmation
      ? onSubmitQuestionnaireAnswers?.(message, true)
      : onSubmitQuestionnaireAnswers?.(message);
    if (accepted) onQuestionnaireSent?.(instanceKey);
    return accepted === true;
  }
  return (
    <div className="pi-entry-body pi-tool-body">
      {answerSource === "coordinator" ? (
        <span>See the attributed decision in this conversation.</span>
      ) : (
        <QuestionnaireToolWidget
          input={input}
          isRunning={isRunning}
          alreadyAnswered={answerSource === "operator" || sentQuestionnaires?.has(instanceKey)}
          showHeader={false}
          onSubmitAnswers={onSubmitQuestionnaireAnswers ? submit : undefined}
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
          <strong>{label}</strong>
          <span className="pi-tool-meta">
            {formProps.answersByKey?.get(instanceKey) === "coordinator"
              ? "Answered by coordinator"
              : meta}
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
          <strong>{label}</strong>
          <span className="pi-tool-meta">
            {formProps.answersByKey?.get(instanceKey) === "coordinator"
              ? "Answered by coordinator"
              : meta}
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

export function QuestionnaireProtocolEntry({
  entry,
  index,
  protocolParts,
  copyAssistantReply = false,
  collapseQuestionnaire,
  recent,
  onInspectMessage,
  ...formProps
}: {
  entry: Extract<PiRpcActivityEntry, { type: "text" }>;
  index: number;
  protocolParts: QuestionnaireMessageParts;
  copyAssistantReply?: boolean;
  collapseQuestionnaire: boolean;
  recent: boolean;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
} & ActivityQuestionnaireProps) {
  const hasNonProtocolText = protocolParts.some(
    (part) => part.type === "text" && part.text.trim().length > 0,
  );
  const forms = protocolParts.flatMap((part, partIndex) =>
    part.type === "questionnaire"
      ? [{ key: questionnaireProtocolInstanceKey(entry, index, partIndex), payload: part.payload }]
      : [],
  );
  if (!hasNonProtocolText && forms.length === 1) {
    const { key, payload } = forms[0];
    return (
      <QuestionnaireProtocolDetails
        {...formProps}
        instanceKey={key}
        payload={payload}
        summaryControl={<MessageTraceControl entry={entry} onInspect={onInspectMessage} />}
        defaultOpen={!collapseQuestionnaire}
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
              renderMarkdown={canCopy || !collapseQuestionnaire}
              copyCode={canCopy}
              onOpenMarkdownLink={formProps.onOpenMarkdownLink}
              resolveFileReference={formProps.resolveFileReference}
            />
          ) : null;
        }
        const key = questionnaireProtocolInstanceKey(entry, index, partIndex);
        return (
          <QuestionnaireProtocolDetails
            {...formProps}
            key={key}
            instanceKey={key}
            payload={part.payload}
            defaultOpen={
              key === formProps.openQuestionnaireKey ||
              (recent && formProps.answersByKey?.get(key) !== "coordinator")
            }
          />
        );
      })}
    </LazyActivityDetails>
  );
}
