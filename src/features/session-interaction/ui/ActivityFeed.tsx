/**
 * ActivityFeed — renders the Pi session activity log.
 * Extracted from PiHarnessPanel's inline IIFE (T098).
 * Handles tool-use/tool-result pairing, collapse logic,
 * streaming indicators, and special-case rendering for edit/write tools.
 */
import React, { useEffect, useMemo, useRef } from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { MessageTraceControl } from "../../../components/MessageTraceControl";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { PiToolOutput } from "./PiToolOutput";
import { ToolLogText } from "./ToolLogText";
import { ActivityEntry, PiTextBody } from "./PiActivityEntry";
import { ToolRouteIndicator } from "../../../components/ToolRouteIndicator";
import type { PiMarkdownLinkHandler } from "./PiActivityEntry";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiReadFileReference, PiReadFileRow } from "./PiReadFileReference";
import { filePathFromToolInput, isSuccessfulReadFile } from "../domain/readFilePresentation";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { QuestionnaireToolWidget } from "./QuestionnaireToolWidget";
import {
  createEmptyQuestionnaireDraft,
  isConfirmationQuestionnaire,
  parseQuestionnairePayload,
  parsePivanQuestionnaireMessageParts,
  type QuestionnaireDraft,
  type QuestionnaireDraftsByInstance,
  type QuestionnairePayload,
} from "../domain/questionnaire";
import {
  formatToolInput,
  formatToolResultMeta,
  getToolDisplayInfo,
  isReadEquivalentTool,
  truncateJson,
} from "../../../shared/pi";
import { buildActivityFeedRenderPlan } from "../domain/piRpcActivityFeedPlan";

interface ActivityFeedProps {
  activityLog: PiRpcActivityEntry[];
  onInspectTool?: (toolId: string) => void;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
  isRunning: boolean;
  hideThinking?: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
  onSubmitQuestionnaireAnswers?: (message: string) => void;
  onHydrateCompactEntry?: (compactId: string) => void;
  onReleaseCompactEntry?: (compactId: string) => void;
  canHydrateCompactEntry?: (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) => boolean;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
}

function toolInspectionHandler(toolId: string, onInspectTool?: (toolId: string) => void) {
  return onInspectTool ? () => onInspectTool(toolId) : undefined;
}

const COMPLETED_MARKDOWN_RENDER_WINDOW = 12;
const RECENT_VISIBLE_NON_USER_WINDOW = 40;
const EXPANDED_THINKING_ENTRY_WINDOW = 3;

function questionnaireProtocolSummary(payload: QuestionnairePayload) {
  const isConfirmation = isConfirmationQuestionnaire(payload);
  return {
    label: isConfirmation ? "Confirmation" : "Questionnaire",
    meta: isConfirmation
      ? "confirm or comment"
      : `${payload.questions.length} question${payload.questions.length === 1 ? "" : "s"}`,
  };
}

function shouldCollapseQuestionnaireDetails(
  index: number,
  recentVisibleNonUserIndexes: ReadonlySet<number>,
) {
  return !recentVisibleNonUserIndexes.has(index);
}

function questionnaireToolInstanceKey(toolUseId: string) {
  return `tool:${toolUseId}`;
}

function questionnaireProtocolInstanceKey(
  entry: PiRpcActivityEntry,
  entryIndex: number,
  partIndex: number,
) {
  const timestamp = "ts" in entry && typeof entry.ts === "number" ? entry.ts : "unknown";
  return `protocol:${entryIndex}:${timestamp}:part:${partIndex}`;
}

function QuestionnaireProtocolDetails({
  instanceKey,
  payload,
  summaryControl,
  defaultOpen,
  isRunning,
  onSubmitQuestionnaireAnswers,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
}: {
  instanceKey: string;
  payload: QuestionnairePayload;
  summaryControl?: React.ReactNode;
  defaultOpen: boolean;
  isRunning: boolean;
  onSubmitQuestionnaireAnswers?: (message: string) => void;
  questionnaireDrafts?: QuestionnaireDraftsByInstance;
  onQuestionnaireDraftChange?: (instanceKey: string, draft: QuestionnaireDraft) => void;
  onClearQuestionnaireDraft?: (instanceKey: string) => void;
}) {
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
          <span className="pi-tool-meta">{meta}</span>
          {summaryControl}
        </>
      }
    >
      <div className="pi-entry-body pi-tool-body">
        <QuestionnaireToolWidget
          input={payload}
          disabled={isRunning}
          showHeader={false}
          onSubmitAnswers={onSubmitQuestionnaireAnswers}
          draft={onQuestionnaireDraftChange ? draft : undefined}
          onDraftChange={
            onQuestionnaireDraftChange
              ? (nextDraft) => onQuestionnaireDraftChange(instanceKey, nextDraft)
              : undefined
          }
        />
      </div>
    </LazyActivityDetails>
  );
}

export function ActivityFeed({
  activityLog,
  onInspectTool,
  onInspectMessage,
  isRunning,
  hideThinking,
  onOpenMarkdownLink,
  resolveFileReference,
  onSubmitQuestionnaireAnswers,
  onHydrateCompactEntry,
  onReleaseCompactEntry,
  canHydrateCompactEntry,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
}: ActivityFeedProps) {
  const renderPlan = useMemo(() => buildActivityFeedRenderPlan(activityLog), [activityLog]);

  const rendered: React.ReactNode[] = [];
  const skip = new Set<number>();
  const currentTurnStartIdx =
    renderPlan.latestUserInputIdx === -1 ? 0 : renderPlan.latestUserInputIdx;

  const visibleNonUserIndexes: number[] = [];
  let newestCompletionIndex = -1;
  for (let i = 0; i < activityLog.length; i++) {
    // Every completion ages the previous result, including excluded/unpaired tools.
    if (activityLog[i].type === "tool-result") newestCompletionIndex = i;
    if (renderPlan.pairedResultIndexes.has(i) || renderPlan.hiddenStatusIndexes.has(i)) continue;
    const entry = activityLog[i];
    if (entry.type === "thinking" && hideThinking) continue;
    if (
      entry.type !== "user-input" &&
      !(entry.type === "compact" && entry.originalType === "user-input")
    ) {
      visibleNonUserIndexes.push(i);
    }
  }
  const recentVisibleNonUserIndexes = new Set(
    visibleNonUserIndexes.slice(-RECENT_VISIBLE_NON_USER_WINDOW),
  );
  const collapsedQuestionnaireKeys: string[] = [];
  for (let i = 0; i < activityLog.length; i++) {
    if (renderPlan.pairedResultIndexes.has(i) || renderPlan.hiddenStatusIndexes.has(i)) continue;
    const entry = activityLog[i];
    if (!shouldCollapseQuestionnaireDetails(i, recentVisibleNonUserIndexes)) continue;
    if (entry.type === "tool-use" && "id" in entry && entry.name === "questionnaire") {
      collapsedQuestionnaireKeys.push(questionnaireToolInstanceKey(entry.id));
      continue;
    }
    if (entry.type === "text") {
      const protocolParts = parsePivanQuestionnaireMessageParts(entry.delta);
      protocolParts?.forEach((part, partIndex) => {
        if (part.type === "questionnaire") {
          collapsedQuestionnaireKeys.push(questionnaireProtocolInstanceKey(entry, i, partIndex));
        }
      });
    }
  }
  const collapsedQuestionnaireKeySignature = collapsedQuestionnaireKeys.join("\u0000");
  const lastCollapsedQuestionnaireKeySignatureRef = useRef("");
  useEffect(() => {
    if (!collapsedQuestionnaireKeySignature) {
      lastCollapsedQuestionnaireKeySignatureRef.current = "";
      return;
    }
    if (lastCollapsedQuestionnaireKeySignatureRef.current === collapsedQuestionnaireKeySignature) {
      return;
    }
    lastCollapsedQuestionnaireKeySignatureRef.current = collapsedQuestionnaireKeySignature;
    for (const key of collapsedQuestionnaireKeySignature.split("\u0000")) {
      onClearQuestionnaireDraft?.(key);
    }
  }, [collapsedQuestionnaireKeySignature, onClearQuestionnaireDraft]);

  if (activityLog.length === 0) return null;

  const markdownIndexes: number[] = [];
  for (let i = activityLog.length - 1; i >= 0; i--) {
    const entry = activityLog[i];
    if (entry.type === "thinking" && hideThinking) continue;
    if (entry.type !== "text" && entry.type !== "thinking") continue;
    const isInLatestTurn = i >= currentTurnStartIdx;
    const isStreaming =
      isRunning &&
      isInLatestTurn &&
      (entry.type === "text" || (entry.type === "thinking" && !entry.complete));
    if (isStreaming) continue;
    markdownIndexes.push(i);
    if (markdownIndexes.length >= COMPLETED_MARKDOWN_RENDER_WINDOW) break;
  }
  const recentMarkdownIndexes = new Set(markdownIndexes);
  const visibleThinkingIndexes: number[] = [];
  for (let i = 0; i < activityLog.length; i++) {
    const entry = activityLog[i];
    if (entry.type === "thinking" && !hideThinking) visibleThinkingIndexes.push(i);
  }
  const expandedThinkingIndexes = new Set(
    visibleThinkingIndexes.slice(-EXPANDED_THINKING_ENTRY_WINDOW),
  );

  for (let i = 0; i < activityLog.length; i++) {
    if (skip.has(i) || renderPlan.hiddenStatusIndexes.has(i)) continue;
    const entry = activityLog[i];

    if (
      (entry.type === "tool-call-streaming" || entry.type === "tool-output-streaming") &&
      renderPlan.hiddenStreamingToolIndexes.has(i)
    ) {
      continue;
    }

    // ── Tool-use + tool-result pairing ──
    if (entry.type === "tool-use" && "id" in entry) {
      const tu = entry;
      const resultIdx = renderPlan.pairedResultIndexByToolUseIndex.get(i);
      if (resultIdx !== undefined && !skip.has(resultIdx)) {
        skip.add(resultIdx);
        const tr = activityLog[resultIdx] as Extract<PiRpcActivityEntry, { type: "tool-result" }>;
        const origin = tr.origin ?? tu.origin;
        const isEditTool = tu.name === "edit";
        const isWriteTool = tu.name === "write";
        const isReadTool = isReadEquivalentTool(tu.name);
        const isBashTool = tu.name === "bash";
        const toolInput = tu.input as Record<string, unknown>;
        const toolFilePath = filePathFromToolInput(toolInput);
        const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
        const toolDetail =
          toolDisplay.detail || formatToolInput(tu.name, tu.input) || truncateJson(tu.input, 80);
        const resultMeta = tr.resultMeta ?? formatToolResultMeta(tr.content);
        const isEmptyPreviousWrite = isWriteTool && tr.diffPayload?.before === "";
        if (tu.name === "questionnaire") {
          const questionnairePayload = parseQuestionnairePayload(tu.input);
          const isConfirmation = questionnairePayload
            ? isConfirmationQuestionnaire(questionnairePayload)
            : false;
          const questionnaireLabel = isConfirmation ? "Confirmation" : "Questionnaire";
          const questionnaireMeta = questionnairePayload
            ? isConfirmation
              ? "confirm or comment"
              : `${questionnairePayload.questions.length} question${questionnairePayload.questions.length === 1 ? "" : "s"}`
            : resultMeta;
          const collapseQuestionnaire = shouldCollapseQuestionnaireDetails(
            i,
            recentVisibleNonUserIndexes,
          );
          const instanceKey = questionnaireToolInstanceKey(tu.id);
          rendered.push(
            <LazyActivityDetails
              key={i}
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
                  <span className="pi-tool-meta">{questionnaireMeta}</span>
                  <ToolRouteIndicator
                    status={tr.isError ? "error" : "done"}
                    onInspect={toolInspectionHandler(tu.id, onInspectTool)}
                  />
                </>
              }
            >
              <div className="pi-entry-body pi-tool-body">
                <QuestionnaireToolWidget
                  input={tu.input}
                  resultContent={tr.content}
                  isError={tr.isError}
                  disabled={isRunning}
                  showHeader={false}
                  onSubmitAnswers={onSubmitQuestionnaireAnswers}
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
              </div>
            </LazyActivityDetails>,
          );
          continue;
        }
        if (isSuccessfulReadFile(tu.name, tr.isError, toolFilePath)) {
          rendered.push(
            <PiReadFileRow
              key={i}
              className={`pi-tool-entry ${toolDisplay.className}`}
              label={toolDisplay.label}
              icon={toolDisplay.icon}
              filePath={toolFilePath}
              meta={resultMeta}
              onInspect={toolInspectionHandler(tu.id, onInspectTool)}
            />,
          );
          continue;
        }
        const expandCompletedResult =
          !isReadTool &&
          !isEditTool &&
          !isWriteTool &&
          resultIdx === newestCompletionIndex &&
          recentVisibleNonUserIndexes.has(i);
        rendered.push(
          <LazyActivityDetails
            // Like thinking's open-to-lazy transition, aging remounts closed and detaches
            // the old body. Ordinary rerenders preserve native manual disclosure choices.
            key={`${i}:${expandCompletedResult}`}
            className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
            summaryClassName="pi-entry-summary pi-tool-summary pi-tool-summary-has-route"
            defaultOpen={expandCompletedResult}
            lazy={!expandCompletedResult}
            summary={
              <>
                <span className="pi-tool-icon">{toolDisplay.icon}</span>
                <strong>{toolDisplay.label}</strong>
                {toolDetail && (
                  <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
                    {toolDetail}
                  </span>
                )}
                <span className="pi-tool-meta">{tr.isError ? "error" : resultMeta}</span>
                <ToolRouteIndicator
                  status={tr.isError ? "error" : "done"}
                  onInspect={toolInspectionHandler(tu.id, onInspectTool)}
                />
              </>
            }
          >
            <div className="pi-entry-body pi-tool-body">
              {isEmptyPreviousWrite && tr.diffPayload ? (
                <PiCodePreview content={tr.diffPayload.after} filePath={toolFilePath} />
              ) : (isEditTool || isWriteTool) && tu.input && tr.diffPayload ? (
                <PiStaticDiffViewer
                  input={tu.input}
                  filePath={toolFilePath}
                  diffPayload={tr.diffPayload}
                />
              ) : isWriteTool && tu.input ? (
                <PiCodePreview
                  content={(toolInput.content as string) || ""}
                  filePath={toolFilePath}
                />
              ) : isReadTool && toolFilePath ? (
                <PiReadFileReference filePath={toolFilePath} meta={resultMeta} />
              ) : isEditTool && tu.input ? (
                <PiStaticDiffViewer input={tu.input} filePath={toolFilePath} />
              ) : isBashTool ? (
                <div className="pi-bash-result">
                  {toolDetail && (
                    <pre className="pi-bash-command">
                      $ <ToolLogText text={toolDetail} mode="input" origin={origin} />
                    </pre>
                  )}
                  <div className="pi-tool-result-label">Result · {resultMeta}</div>
                  <PiToolOutput
                    key={tu.id}
                    content={tr.content}
                    origin={origin}
                    toolName={tu.name}
                    sessionPreview
                  />
                </div>
              ) : (
                <PiToolOutput
                  key={tu.id}
                  content={tr.content}
                  origin={origin}
                  toolName={tu.name}
                  sessionPreview
                />
              )}
            </div>
          </LazyActivityDetails>,
        );
        continue;
      }
    }

    if (entry.type === "text") {
      const protocolParts = parsePivanQuestionnaireMessageParts(entry.delta);
      if (protocolParts) {
        const hasNonProtocolText = protocolParts.some(
          (part) => part.type === "text" && part.text.trim().length > 0,
        );
        const questionnaireParts = protocolParts.filter(
          (part): part is { type: "questionnaire"; payload: QuestionnairePayload } =>
            part.type === "questionnaire",
        );
        const collapseQuestionnaire = shouldCollapseQuestionnaireDetails(
          i,
          recentVisibleNonUserIndexes,
        );
        const questionnaireKeys = protocolParts.flatMap((part, partIndex) =>
          part.type === "questionnaire"
            ? [questionnaireProtocolInstanceKey(entry, i, partIndex)]
            : [],
        );
        if (!hasNonProtocolText && questionnaireParts.length === 1) {
          rendered.push(
            <QuestionnaireProtocolDetails
              key={i}
              instanceKey={questionnaireKeys[0] ?? questionnaireProtocolInstanceKey(entry, i, 0)}
              payload={questionnaireParts[0].payload}
              summaryControl={<MessageTraceControl entry={entry} onInspect={onInspectMessage} />}
              defaultOpen={!collapseQuestionnaire}
              isRunning={isRunning}
              onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
              questionnaireDrafts={questionnaireDrafts}
              onQuestionnaireDraftChange={onQuestionnaireDraftChange}
              onClearQuestionnaireDraft={onClearQuestionnaireDraft}
            />,
          );
          continue;
        }

        rendered.push(
          <LazyActivityDetails
            key={i}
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
              <>
                💬 Assistant
                <MessageTraceControl entry={entry} onInspect={onInspectMessage} />
              </>
            }
          >
            {protocolParts.map((part, partIndex) => {
              if (part.type === "text") {
                const visibleText = part.text.trim();
                return visibleText ? (
                  <PiTextBody
                    key={`text-${partIndex}`}
                    text={visibleText}
                    renderMarkdown={recentMarkdownIndexes.has(i)}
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
                  onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
                  questionnaireDrafts={questionnaireDrafts}
                  onQuestionnaireDraftChange={onQuestionnaireDraftChange}
                  onClearQuestionnaireDraft={onClearQuestionnaireDraft}
                />
              );
            })}
          </LazyActivityDetails>,
        );
        continue;
      }
    }

    // ── Hide thinking if setting enabled ──
    if (entry.type === "thinking" && hideThinking) continue;

    const isUser = entry.type === "user-input";
    const isInitialPrompt = entry.type === "initial-prompt";
    const isInLatestTurn = i >= currentTurnStartIdx;

    // Keep current-turn text/thinking in raw <pre> mode for the whole turn.
    const isStreaming =
      isRunning &&
      isInLatestTurn &&
      (entry.type === "text" || (entry.type === "thinking" && !entry.complete));

    // Keep only the latest completed assistant/thinking messages open as
    // markdown. Older transcript bodies stay collapsed/lazy so history remains
    // available without mounting every large message into the WebView DOM.
    const isCompletedTextOrThinking =
      (entry.type === "text" || entry.type === "thinking") && !isStreaming;
    const collapse = isCompletedTextOrThinking
      ? entry.type === "thinking"
        ? !expandedThinkingIndexes.has(i)
        : !recentMarkdownIndexes.has(i)
      : isInitialPrompt || entry.type === "compact"
        ? !recentVisibleNonUserIndexes.has(i)
        : !isUser && !isInLatestTurn && !recentVisibleNonUserIndexes.has(i) && !isStreaming;

    // ── Pending tool detection (only when session is running) ──
    const isPendingTool =
      isRunning &&
      entry.type === "tool-use" &&
      "id" in entry &&
      !renderPlan.pairedResultIndexByToolUseIndex.has(i);

    rendered.push(
      <ActivityEntry
        key={i}
        entry={entry}
        sessionOutputPreview
        onInspectTool={onInspectTool}
        onInspectMessage={onInspectMessage}
        isStreaming={isStreaming}
        collapsed={collapse}
        isPendingTool={isPendingTool}
        isRunning={isRunning}
        renderMarkdown={recentMarkdownIndexes.has(i)}
        onOpenMarkdownLink={onOpenMarkdownLink}
        resolveFileReference={resolveFileReference}
        onHydrateCompactEntry={onHydrateCompactEntry}
        onReleaseCompactEntry={onReleaseCompactEntry}
        canHydrateCompactEntry={canHydrateCompactEntry}
      />,
    );
  }
  return <>{rendered}</>;
}
