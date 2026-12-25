import React from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { MessageTraceControl } from "./MessageTraceControl";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { isHydratableActivityType } from "../../../shared/piRpcActivityLog";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { LazyActivityDetails } from "./LazyActivityDetails";
import type { PiMarkdownLinkHandler } from "./PiMarkdown";
import {
  AssistantMessageEntry,
  InitialPromptEntry,
  QuestionEntry,
  StatusEntry,
  ThinkingEntry,
  UserInputEntry,
} from "./PiMessageActivityEntries";
import {
  StreamingToolCallEntry,
  StreamingToolOutputEntry,
  ToolResultEntry,
  ToolUseEntry,
} from "./PiToolActivityEntries";
export { PiTextBody } from "./PiMarkdown";
export { ReplyCopyButton } from "./ReplyCopyButton";
export type { PiMarkdownLinkHandler } from "./PiMarkdown";

export interface EntryProps {
  entry: PiRpcActivityEntry;
  isStreaming: boolean;
  collapsed?: boolean;
  defaultExpandedToolContent?: boolean;
  sessionOutputPreview?: boolean;
  eventTurnTask?: string | null;
  copyAssistantReply?: boolean;
  assistantLikeId?: string;
  onInspectTool?: (toolId: string) => void;
  onInspectMessage?: (target: AiActivityMessageTarget) => void;
  autoFollowToolContent?: boolean;
  isPendingTool?: boolean;
  isRunning?: boolean;
  renderMarkdown?: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
  onHydrateCompactEntry?: (compactId: string) => void;
  onReleaseCompactEntry?: (compactId: string) => void;
  canHydrateCompactEntry?: (entry: Extract<PiRpcActivityEntry, { type: "compact" }>) => boolean;
}

const ActivityEntryView = function ActivityEntry({
  entry,
  isStreaming,
  collapsed,
  defaultExpandedToolContent = false,
  sessionOutputPreview = false,
  eventTurnTask,
  copyAssistantReply,
  assistantLikeId,
  onInspectTool,
  onInspectMessage,
  autoFollowToolContent = true,
  isPendingTool,
  isRunning,
  renderMarkdown = true,
  onOpenMarkdownLink,
  resolveFileReference,
  onHydrateCompactEntry,
  onReleaseCompactEntry,
  canHydrateCompactEntry,
}: EntryProps) {
  switch (entry.type) {
    case "text":
      return (
        <AssistantMessageEntry
          entry={entry}
          isStreaming={isStreaming}
          collapsed={collapsed}
          onInspectMessage={onInspectMessage}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
          sessionOutputPreview={sessionOutputPreview}
          copyAssistantReply={copyAssistantReply}
          assistantLikeId={assistantLikeId}
          renderMarkdown={renderMarkdown}
        />
      );
    case "thinking":
      return (
        <ThinkingEntry
          entry={entry}
          isStreaming={isStreaming}
          collapsed={collapsed}
          onInspectMessage={onInspectMessage}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
          renderMarkdown={renderMarkdown}
        />
      );
    case "tool-use":
      return (
        <ToolUseEntry
          entry={entry}
          collapsed={collapsed}
          defaultExpandedToolContent={defaultExpandedToolContent}
          onInspectTool={onInspectTool}
          isPendingTool={isPendingTool}
          isRunning={isRunning}
        />
      );
    case "tool-result":
      return (
        <ToolResultEntry
          entry={entry}
          collapsed={collapsed}
          defaultExpandedToolContent={defaultExpandedToolContent}
          sessionOutputPreview={sessionOutputPreview}
          onInspectTool={onInspectTool}
        />
      );
    case "question":
      return <QuestionEntry entry={entry} collapsed={collapsed} />;
    case "user-input":
      return <UserInputEntry entry={entry} />;
    case "initial-prompt":
      return (
        <InitialPromptEntry
          entry={entry}
          collapsed={collapsed}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
        />
      );
    case "tool-call-streaming":
      return (
        <StreamingToolCallEntry
          entry={entry}
          onInspectTool={onInspectTool}
          autoFollowToolContent={autoFollowToolContent}
          isRunning={isRunning}
        />
      );
    case "tool-output-streaming":
      return (
        <StreamingToolOutputEntry
          entry={entry}
          collapsed={collapsed}
          onInspectTool={onInspectTool}
          sessionOutputPreview={sessionOutputPreview}
        />
      );
    case "status":
      return (
        <StatusEntry
          entry={entry}
          eventTurnTask={eventTurnTask}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
        />
      );
    case "compact":
      if (entry.delivery) {
        return (
          <StatusEntry
            entry={{ status: entry.detail ?? entry.title, delivery: entry.delivery }}
            eventTurnTask={eventTurnTask}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
          />
        );
      }
      return (
        <CompactActivityEntry
          entry={entry}
          collapsed={collapsed}
          defaultExpandedToolContent={defaultExpandedToolContent}
          sessionOutputPreview={sessionOutputPreview}
          copyAssistantReply={copyAssistantReply}
          onInspectTool={onInspectTool}
          onInspectMessage={onInspectMessage}
          autoFollowToolContent={autoFollowToolContent}
          isRunning={isRunning}
          renderMarkdown={renderMarkdown}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
          onHydrateCompactEntry={onHydrateCompactEntry}
          onReleaseCompactEntry={onReleaseCompactEntry}
          canHydrateCompactEntry={canHydrateCompactEntry}
        />
      );
    default:
      return null;
  }
};

export const ActivityEntry = React.memo(ActivityEntryView);

function CompactActivityEntry({
  entry,
  collapsed,
  onInspectTool,
  onInspectMessage,
  isRunning,
  onOpenMarkdownLink,
  resolveFileReference,
  onHydrateCompactEntry,
  onReleaseCompactEntry,
  canHydrateCompactEntry,
  defaultExpandedToolContent,
  sessionOutputPreview,
  copyAssistantReply,
  autoFollowToolContent,
  renderMarkdown,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>;
  defaultExpandedToolContent: boolean;
  sessionOutputPreview: boolean;
  autoFollowToolContent: boolean;
  renderMarkdown: boolean;
} & Pick<
  EntryProps,
  | "collapsed"
  | "copyAssistantReply"
  | "onInspectTool"
  | "onInspectMessage"
  | "isRunning"
  | "onOpenMarkdownLink"
  | "resolveFileReference"
  | "onHydrateCompactEntry"
  | "onReleaseCompactEntry"
  | "canHydrateCompactEntry"
>) {
  const compactId = entry.id;
  const compactOpenRef = React.useRef(false);
  const releaseCompactRef = React.useRef(onReleaseCompactEntry);
  React.useLayoutEffect(() => {
    releaseCompactRef.current = onReleaseCompactEntry;
  }, [onReleaseCompactEntry]);
  React.useEffect(() => {
    compactOpenRef.current = false;
    const release = releaseCompactRef.current;
    return () => {
      if (compactId && compactOpenRef.current) release?.(compactId);
    };
  }, [compactId]);

  const canAttemptHydration =
    isHydratableActivityType(entry.originalType) &&
    Boolean(onHydrateCompactEntry) &&
    (Boolean(entry.hydrateRef) || Boolean(canHydrateCompactEntry?.(entry)));
  return (
    <LazyActivityDetails
      key={entry.id}
      className="pi-entry-collapsible pi-entry-compact"
      summaryClassName="pi-entry-summary pi-tool-summary"
      defaultOpen={!collapsed}
      onOpenChange={(open) => {
        const wasOpen = compactOpenRef.current;
        compactOpenRef.current = open;
        if (open) {
          if (!wasOpen && canAttemptHydration) {
            onHydrateCompactEntry?.(entry.id);
          }
          return;
        }
        onReleaseCompactEntry?.(entry.id);
      }}
      summary={
        <>
          <span className="pi-tool-icon">◦</span>
          <strong>{entry.title}</strong>
          {entry.detail ? (
            <span className="pi-tool-detail pi-tool-detail-text">{entry.detail}</span>
          ) : null}
          {entry.meta ? <span className="pi-tool-meta">{entry.meta}</span> : null}
          <MessageTraceControl entry={entry} onInspect={onInspectMessage} />
        </>
      }
    >
      <div className="pi-entry-body pi-compact-hydration-body">
        {entry.hydratedEntry ? (
          <div className="pi-compact-hydrated-entry">
            <div className="pi-tool-result-label">Original entry</div>
            <ActivityEntryView
              entry={entry.hydratedEntry}
              isStreaming={false}
              collapsed={false}
              defaultExpandedToolContent={defaultExpandedToolContent}
              sessionOutputPreview={sessionOutputPreview}
              copyAssistantReply={copyAssistantReply && entry.originalType === "text"}
              assistantLikeId={entry.traceId}
              onInspectTool={onInspectTool}
              autoFollowToolContent={autoFollowToolContent}
              isPendingTool={false}
              isRunning={isRunning}
              renderMarkdown={renderMarkdown}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
              onHydrateCompactEntry={onHydrateCompactEntry}
              onReleaseCompactEntry={onReleaseCompactEntry}
              canHydrateCompactEntry={canHydrateCompactEntry}
            />
          </div>
        ) : canAttemptHydration ? (
          <div className="pi-compact-hydration-actions">
            <button
              type="button"
              className="secondary-button compact-button"
              disabled={entry.hydrateStatus === "loading"}
              onClick={(event) => {
                event.preventDefault();
                onHydrateCompactEntry?.(entry.id);
              }}
            >
              {entry.hydrateStatus === "loading" ? "Loading original…" : "Expand original"}
            </button>
            {entry.hydrateStatus === "error" && entry.hydrateError ? (
              <span className="pi-compact-hydration-error">{entry.hydrateError}</span>
            ) : null}
          </div>
        ) : (
          <span className="pi-entry-body muted">Original content unavailable.</span>
        )}
      </div>
    </LazyActivityDetails>
  );
}
