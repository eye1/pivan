import React, { useEffect, useMemo, useRef } from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { isReadEquivalentTool } from "../../../shared/pi";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { filePathFromToolInput, isSuccessfulReadFile } from "../domain/readFilePresentation";
import {
  buildActivityFeedExpansionPlan,
  buildActivityFeedRenderPlan,
  questionnaireProtocolInstanceKey,
} from "../domain/piRpcActivityFeedPlan";
import {
  QuestionnaireProtocolEntry,
  QuestionnaireToolPairEntry,
  type ActivityQuestionnaireProps,
} from "./ActivityFeedQuestionnaireEntries";
import { GenericToolPairEntry, ReadFileToolPairEntry } from "./ActivityFeedToolPairEntries";
import { ActivityEntry, type PiMarkdownLinkHandler } from "./PiActivityEntry";

interface ActivityFeedProps extends ActivityQuestionnaireProps {
  activityLog: PiRpcActivityEntry[];
  onInspectTool?: (toolId: string) => void;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
  hideThinking?: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
  onHydrateCompactEntry?: (compactId: string) => void;
  onReleaseCompactEntry?: (compactId: string) => void;
  canHydrateCompactEntry?: (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) => boolean;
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

function ActivityFeedView({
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

  const {
    completedActivityIndex,
    streamingIndexes,
    protocolPartsByIndex,
    recentAssistantIndexes,
    recentVisibleNonUserIndexes,
  } = buildActivityFeedExpansionPlan(activityLog, renderPlan, isRunning, hideThinking);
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
      const protocolParts = protocolPartsByIndex.get(i);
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

  for (let i = 0; i < activityLog.length; i++) {
    if (skip.has(i) || renderPlan.hiddenStatusIndexes.has(i)) continue;
    const entry = activityLog[i];

    if (
      (entry.type === "tool-call-streaming" || entry.type === "tool-output-streaming") &&
      renderPlan.hiddenStreamingToolIndexes.has(i)
    ) {
      continue;
    }

    if (entry.type === "tool-use" && "id" in entry) {
      const tu = entry;
      const resultIdx = renderPlan.pairedResultIndexByToolUseIndex.get(i);
      if (resultIdx !== undefined && !skip.has(resultIdx)) {
        skip.add(resultIdx);
        const tr = activityLog[resultIdx] as Extract<PiRpcActivityEntry, { type: "tool-result" }>;
        const toolFilePath = filePathFromToolInput(tu.input as Record<string, unknown>);
        if (tu.name === "questionnaire") {
          rendered.push(
            <QuestionnaireToolPairEntry
              key={i}
              tu={tu}
              tr={tr}
              collapseQuestionnaire={shouldCollapseQuestionnaireDetails(
                i,
                recentVisibleNonUserIndexes,
              )}
              instanceKey={questionnaireToolInstanceKey(tu.id)}
              isRunning={isRunning}
              onInspectTool={onInspectTool}
              onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
              questionnaireDrafts={questionnaireDrafts}
              onQuestionnaireDraftChange={onQuestionnaireDraftChange}
              onClearQuestionnaireDraft={onClearQuestionnaireDraft}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
            />,
          );
          continue;
        }
        if (isSuccessfulReadFile(tu.name, tr.isError, toolFilePath)) {
          rendered.push(
            <ReadFileToolPairEntry
              key={i}
              tu={tu}
              tr={tr}
              toolFilePath={toolFilePath}
              onInspectTool={onInspectTool}
            />,
          );
          continue;
        }
        const isReadTool = isReadEquivalentTool(tu.name);
        const expandCompletedResult =
          !isReadTool && resultIdx === completedActivityIndex && recentVisibleNonUserIndexes.has(i);
        rendered.push(
          <GenericToolPairEntry
            key={`${i}:${expandCompletedResult}`}
            tu={tu}
            tr={tr}
            toolFilePath={toolFilePath}
            isReadTool={isReadTool}
            expandCompletedResult={expandCompletedResult}
            onInspectTool={onInspectTool}
          />,
        );
        continue;
      }
    }

    if (entry.type === "text") {
      const protocolParts = protocolPartsByIndex.get(i);
      if (protocolParts) {
        rendered.push(
          <QuestionnaireProtocolEntry
            key={i}
            entry={entry}
            index={i}
            protocolParts={protocolParts}
            collapseQuestionnaire={shouldCollapseQuestionnaireDetails(
              i,
              recentVisibleNonUserIndexes,
            )}
            isRunning={isRunning}
            onInspectMessage={onInspectMessage}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
            onSubmitQuestionnaireAnswers={onSubmitQuestionnaireAnswers}
            questionnaireDrafts={questionnaireDrafts}
            onQuestionnaireDraftChange={onQuestionnaireDraftChange}
            onClearQuestionnaireDraft={onClearQuestionnaireDraft}
          />,
        );
        continue;
      }
    }

    if (entry.type === "thinking" && hideThinking) continue;

    const isUser = entry.type === "user-input";
    const isInitialPrompt = entry.type === "initial-prompt";
    const isInLatestTurn = i >= currentTurnStartIdx;

    const isStreaming = streamingIndexes.has(i);

    const isCompletedTextOrThinking =
      (entry.type === "text" || entry.type === "thinking") && !isStreaming;
    const collapse = isCompletedTextOrThinking
      ? entry.type === "thinking"
        ? i !== completedActivityIndex
        : !recentAssistantIndexes.has(i)
      : isInitialPrompt || entry.type === "compact"
        ? !recentVisibleNonUserIndexes.has(i)
        : !isUser && !isInLatestTurn && !recentVisibleNonUserIndexes.has(i) && !isStreaming;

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
        collapsed={entry.type === "tool-result" || collapse}
        isPendingTool={isPendingTool}
        isRunning={isRunning}
        renderMarkdown={
          entry.type === "thinking" ? i === completedActivityIndex : recentAssistantIndexes.has(i)
        }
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

export const ActivityFeed = React.memo(ActivityFeedView);
