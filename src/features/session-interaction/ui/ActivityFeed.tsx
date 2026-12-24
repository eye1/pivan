import React, { useEffect, useRef } from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { useActivityFeedPlan } from "../hooks/useActivityFeedPlan";
import { ActivityFeedEventTurn } from "./ActivityFeedEventTurn";
import {
  InteractionProtocolEntry,
  QuestionnaireToolPairEntry,
  type ActivityQuestionnaireProps,
  type ActivityQuickReplyProps,
} from "./ActivityFeedQuestionnaireEntries";
import { GenericToolPairEntry, ReadFileToolPairEntry } from "./ActivityFeedToolPairEntries";
import { ActivityEntry, type PiMarkdownLinkHandler } from "./PiActivityEntry";

export interface ActivityFeedProps extends ActivityQuestionnaireProps, ActivityQuickReplyProps {
  queuedQuickReplyKey?: string;
  activityLog: PiRpcActivityEntry[];
  copyAssistantReply?: boolean;
  onInspectTool?: (toolId: string) => void;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
  hideThinking?: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
  onHydrateCompactEntry?: (compactId: string) => void;
  onReleaseCompactEntry?: (compactId: string) => void;
  canHydrateCompactEntry?: (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) => boolean;
}

export const ActivityFeed = React.memo(function ActivityFeed({
  activityLog,
  plan,
  copyAssistantReply,
  onInspectTool,
  onInspectMessage,
  isRunning,
  hideThinking,
  openQuestionnaireRef,
  openRepliesRef,
  onQuickReply,
  onOpenMarkdownLink,
  resolveFileReference,
  onSubmitQuestionnaireAnswers,
  queuedQuestionnaireKey,
  onHydrateCompactEntry,
  onReleaseCompactEntry,
  canHydrateCompactEntry,
  questionnaireDrafts,
  onQuestionnaireDraftChange,
  onClearQuestionnaireDraft,
}: ActivityFeedProps & { plan?: ReturnType<typeof useActivityFeedPlan> }) {
  const { rows, collapsedQuestionnaireKeys, openQuestion, openReplies, answersByKey } =
    useActivityFeedPlan({ activityLog, isRunning, hideThinking }, plan);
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

  const questionnaireProps = {
    isRunning,
    openQuestionnaireKey: openQuestion?.key,
    openQuestionnaireRef,
    answersByKey,
    onSubmitQuestionnaireAnswers,
    queuedQuestionnaireKey,
    questionnaireDrafts,
    onQuestionnaireDraftChange,
    onClearQuestionnaireDraft,
    onOpenMarkdownLink,
    resolveFileReference,
  };
  function renderRow(
    row: Exclude<(typeof rows)[number], { kind: "event-turn" }>,
    eventTurnTask?: string | null,
  ) {
    switch (row.kind) {
      case "questionnaire-pair":
        return (
          <QuestionnaireToolPairEntry
            key={row.index}
            tu={row.tu}
            tr={row.tr}
            collapseQuestionnaire={row.collapsed}
            instanceKey={row.instanceKey}
            onInspectTool={onInspectTool}
            {...questionnaireProps}
          />
        );
      case "interaction-protocol":
        return (
          <InteractionProtocolEntry
            key={row.index}
            entry={row.entry}
            index={row.index}
            protocolParts={row.protocolParts}
            copyAssistantReply={copyAssistantReply && !row.isStreaming}
            collapsed={row.collapsed}
            recent={row.recent}
            repliesActive={row.repliesActive}
            openRepliesKey={openReplies?.key}
            openRepliesRef={openRepliesRef}
            onQuickReply={onQuickReply}
            onInspectMessage={onInspectMessage}
            {...questionnaireProps}
          />
        );
      case "read-pair":
        return (
          <ReadFileToolPairEntry
            key={row.index}
            tu={row.tu}
            tr={row.tr}
            toolFilePath={row.toolFilePath}
            onInspectTool={onInspectTool}
          />
        );
      case "tool-pair":
        return (
          <GenericToolPairEntry
            key={`${row.index}:${row.expandCompletedResult}`}
            tu={row.tu}
            tr={row.tr}
            toolFilePath={row.toolFilePath}
            isReadTool={row.isReadTool}
            expandCompletedResult={row.expandCompletedResult}
            onInspectTool={onInspectTool}
          />
        );
      case "entry":
        return (
          <ActivityEntry
            key={row.index}
            entry={row.entry}
            sessionOutputPreview
            eventTurnTask={eventTurnTask}
            copyAssistantReply={copyAssistantReply}
            onInspectTool={onInspectTool}
            onInspectMessage={onInspectMessage}
            isStreaming={row.isStreaming}
            collapsed={row.collapsed}
            isPendingTool={row.isPendingTool}
            isRunning={isRunning}
            renderMarkdown={row.renderMarkdown}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
            onHydrateCompactEntry={onHydrateCompactEntry}
            onReleaseCompactEntry={onReleaseCompactEntry}
            canHydrateCompactEntry={canHydrateCompactEntry}
          />
        );
    }
  }

  return (
    <>
      {rows.map((row) =>
        row.kind === "event-turn" ? (
          <ActivityFeedEventTurn
            key={row.key}
            events={row.events}
            running={row.running}
            inlineReply={row.inlineReply}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
            renderEntries={(open, hasOpened, singleTask) =>
              row.entries.map((entry) => {
                const alwaysVisible = row.visibleIndexes.has(entry.index);
                return alwaysVisible || hasOpened ? (
                  <div
                    key={entry.index}
                    className={alwaysVisible ? undefined : "pi-event-turn-detail"}
                    hidden={!alwaysVisible && !open}
                  >
                    {renderRow(entry, singleTask)}
                  </div>
                ) : null;
              })
            }
          />
        ) : (
          renderRow(row)
        ),
      )}
    </>
  );
});
