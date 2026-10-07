import React from "react";
import type { AiActivityMessageTarget } from "../../../shared/aiActivityMessageIdentity";
import { MessageTraceControl } from "../../../components/MessageTraceControl";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiReadFileReference, PiReadFileRow } from "./PiReadFileReference";
import { isSuccessfulReadFile } from "../domain/readFilePresentation";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { formatToolResultMeta, getToolDisplayInfo, isReadEquivalentTool } from "../../../shared/pi";
import { PiToolOutput } from "./PiToolOutput";
import { ToolLogText } from "./ToolLogText";
import { StreamingToolCallCard } from "./StreamingToolCallCard";
import { ToolRouteIndicator } from "../../../components/ToolRouteIndicator";
import { PiTextBody, type PiMarkdownLinkHandler } from "./PiMarkdown";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { pendingToolElapsedSeconds } from "../../../shared/pendingToolElapsed";
export { PiTextBody } from "./PiMarkdown";
export type { PiMarkdownLinkHandler } from "./PiMarkdown";

function piPromptMeta(text: string): string {
  const lines = text.length === 0 ? 0 : text.split("\n").length;
  return `${lines} ${lines === 1 ? "line" : "lines"} · ${text.length} chars`;
}

function truncatePromptPreview(text: string, maxChars = 180): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

// ── Entry props ──

export interface EntryProps {
  entry: PiRpcActivityEntry;
  isStreaming: boolean;
  collapsed?: boolean;
  defaultExpandedToolContent?: boolean;
  sessionOutputPreview?: boolean;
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

// ── Activity entry (memoized) ──

export const ActivityEntry = React.memo(function ActivityEntry({
  entry,
  isStreaming,
  collapsed,
  defaultExpandedToolContent = false,
  sessionOutputPreview = false,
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
  const compactId = entry.type === "compact" ? entry.id : undefined;
  const compactOpenRef = React.useRef(false);
  const releaseCompactRef = React.useRef(onReleaseCompactEntry);
  React.useLayoutEffect(() => {
    releaseCompactRef.current = onReleaseCompactEntry;
  }, [onReleaseCompactEntry]);
  React.useEffect(() => {
    // Disclosure owns the hydrated body lease; changing sessions/removing the row
    // must release it just like closing, so late reducer settlement stays rejected.
    compactOpenRef.current = false;
    const release = releaseCompactRef.current;
    return () => {
      if (compactId && compactOpenRef.current) release?.(compactId);
    };
  }, [compactId]);

  const toolId =
    entry.type === "tool-use" || entry.type === "tool-call-streaming"
      ? entry.id
      : entry.type === "tool-result" || entry.type === "tool-output-streaming"
        ? entry.toolUseId
        : null;
  const onInspect = onInspectTool && toolId ? () => onInspectTool(toolId) : undefined;
  const messageControl = <MessageTraceControl entry={entry} onInspect={onInspectMessage} />;
  const assistantSummary = <>💬 Assistant{messageControl}</>;
  const thinkingSummary = <>💭 Thinking{messageControl}</>;
  switch (entry.type) {
    case "text":
      if (isStreaming) {
        return (
          <details open={!collapsed} className="pi-entry-collapsible pi-entry-assistant">
            <summary className="pi-entry-summary">{assistantSummary}</summary>
            <div className="pi-entry-body">
              <pre className="pi-entry-pre">{entry.delta}</pre>
            </div>
          </details>
        );
      }
      if (collapsed) {
        return (
          <LazyActivityDetails
            className="pi-entry-collapsible pi-entry-assistant"
            summaryClassName="pi-entry-summary"
            summary={assistantSummary}
          >
            <PiTextBody
              text={entry.delta}
              renderMarkdown={renderMarkdown}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
            />
          </LazyActivityDetails>
        );
      }
      return (
        <details open className="pi-entry-collapsible pi-entry-assistant">
          <summary className="pi-entry-summary">{assistantSummary}</summary>
          <PiTextBody
            text={entry.delta}
            renderMarkdown={renderMarkdown}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
          />
        </details>
      );

    case "thinking":
      if (isStreaming) {
        return (
          <details open={!collapsed} className="pi-entry-collapsible pi-entry-thinking">
            <summary className="pi-entry-summary">{thinkingSummary}</summary>
            <div className="pi-entry-body">
              <pre className="pi-entry-pre">{entry.delta}</pre>
            </div>
          </details>
        );
      }
      if (collapsed) {
        return (
          <LazyActivityDetails
            className="pi-entry-collapsible pi-entry-thinking"
            summaryClassName="pi-entry-summary"
            summary={thinkingSummary}
          >
            <PiTextBody
              text={entry.delta}
              renderMarkdown={renderMarkdown}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
            />
          </LazyActivityDetails>
        );
      }
      return (
        <details open className="pi-entry-collapsible pi-entry-thinking">
          <summary className="pi-entry-summary">{thinkingSummary}</summary>
          <PiTextBody
            text={entry.delta}
            renderMarkdown={renderMarkdown}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
          />
        </details>
      );

    case "tool-use": {
      // Latest AI can force tool details open while the session feed keeps older tools lazy/collapsed.
      const toolDisplay = getToolDisplayInfo(entry.name, entry.input);
      const isEditTool = entry.name === "edit" || entry.name === "write";
      // Until the result arrives, keep file tools visibly active and show the best
      // available preview from the tool input. The final result replaces this with
      // full-file before/after payloads when available.
      if (isEditTool) {
        const raw = entry.input as Record<string, unknown> | undefined;
        const editsList = Array.isArray(raw?.edits)
          ? (raw!.edits as Record<string, unknown>[])
          : raw?.edit
            ? [raw.edit as Record<string, unknown>]
            : raw?.oldText || raw?.old_text
              ? [raw]
              : null;
        const filePath = (raw?.file_path as string) ?? (raw?.path as string) ?? "";
        const editCount = editsList ? editsList.length : 0;
        const content = (raw?.content as string | undefined) ?? "";
        return (
          <LazyActivityDetails
            className="pi-entry-collapsible pi-tool-entry"
            summaryClassName={`pi-entry-summary pi-tool-summary${isPendingTool && isRunning ? " pi-tool-summary-has-route" : ""}`}
            defaultOpen={defaultExpandedToolContent && !collapsed}
            summary={
              <>
                <span className="pi-tool-icon">{toolDisplay.icon}</span>
                <strong>{toolDisplay.label}</strong>
                {filePath && <span className="pi-tool-detail pi-tool-detail-path">{filePath}</span>}
                {editCount > 0 && (
                  <span className="pi-tool-meta">
                    {editCount} {editCount === 1 ? "edit" : "edits"}
                  </span>
                )}
                {isPendingTool && isRunning ? (
                  <>
                    <span className="pi-tool-meta">
                      {entry.name === "write" ? "writing" : "editing"}…
                    </span>
                    <LiveTimer startedAt={entry.startedAt ?? entry.ts} />
                    <ToolRouteIndicator
                      status="running"
                      startedAt={entry.startedAt ?? entry.ts}
                      onInspect={onInspect}
                    />
                  </>
                ) : null}
              </>
            }
          >
            <div className="pi-entry-body pi-tool-body">
              {entry.name === "write" ? (
                <PiCodePreview content={content} filePath={filePath} />
              ) : (
                <PiStaticDiffViewer input={entry.input} filePath={filePath} />
              )}
            </div>
          </LazyActivityDetails>
        );
      }
      return (
        <details
          className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}`}
          open={isPendingTool || (defaultExpandedToolContent && !collapsed)}
        >
          <summary
            className={`pi-entry-summary pi-tool-summary${isPendingTool && isRunning ? " pi-tool-summary-has-route" : ""}`}
          >
            <span className="pi-tool-icon">{toolDisplay.icon}</span>
            <strong>{toolDisplay.label}</strong>
            {toolDisplay.detail && (
              <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
                {toolDisplay.detail}
              </span>
            )}
            {isPendingTool && isRunning ? (
              <>
                <LiveTimer startedAt={entry.startedAt ?? entry.ts} />
                <ToolRouteIndicator
                  status="running"
                  startedAt={entry.startedAt ?? entry.ts}
                  onInspect={onInspect}
                />
              </>
            ) : null}
          </summary>
          <div className="pi-entry-body pi-tool-body">
            {entry.name === "bash" && toolDisplay.detail ? (
              <pre className="pi-bash-command">
                $ <ToolLogText text={toolDisplay.detail} mode="input" origin={entry.origin} />
              </pre>
            ) : (
              <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>
            )}
          </div>
        </details>
      );
    }

    case "tool-result": {
      // Use lightweight previews for file-backed tool results in the activity stream.
      const isWriteResult = entry.toolName === "write" && entry.filePath;
      const isReadResult =
        isReadEquivalentTool(entry.toolName) &&
        typeof entry.filePath === "string" &&
        entry.filePath.length > 0;
      const isEmptyPreviousWrite = isWriteResult && entry.diffPayload?.before === "";
      const isFileDiffResult = Boolean(
        entry.diffPayload && entry.filePath && !isEmptyPreviousWrite,
      );
      const hasFilePath = Boolean(entry.filePath);
      const resultMeta = entry.resultMeta ?? formatToolResultMeta(entry.content);
      if (isSuccessfulReadFile(entry.toolName, entry.isError, entry.filePath)) {
        return (
          <PiReadFileRow
            label="Read result"
            filePath={entry.filePath}
            meta={resultMeta}
            onInspect={onInspect}
          />
        );
      }
      return (
        <LazyActivityDetails
          className="pi-entry-collapsible"
          summaryClassName="pi-entry-summary pi-tool-summary pi-tool-summary-has-route"
          defaultOpen={
            defaultExpandedToolContent && !collapsed ? true : !isFileDiffResult && !collapsed
          }
          lazy={isFileDiffResult && !(defaultExpandedToolContent && !collapsed)}
          summary={
            <>
              <span className="pi-tool-icon">
                {isWriteResult ? "✍️" : isReadResult ? "📖" : "🔧"}
              </span>
              <strong>
                {isWriteResult ? "Write result" : isReadResult ? "Read result" : "Tool result"}
              </strong>
              {hasFilePath && (
                <span className="pi-tool-detail pi-tool-detail-path">{entry.filePath}</span>
              )}
              <span className="pi-tool-meta">{entry.isError ? "error" : resultMeta}</span>
              <ToolRouteIndicator status={entry.isError ? "error" : "done"} onInspect={onInspect} />
            </>
          }
        >
          <div className="pi-entry-body">
            {isReadResult ? (
              <PiReadFileReference filePath={entry.filePath!} meta={resultMeta} />
            ) : isFileDiffResult ? (
              <PiStaticDiffViewer
                input={{}}
                filePath={entry.filePath!}
                diffPayload={entry.diffPayload}
              />
            ) : isWriteResult ? (
              <PiCodePreview
                content={
                  isEmptyPreviousWrite && entry.diffPayload
                    ? entry.diffPayload.after
                    : entry.content
                }
                filePath={entry.filePath!}
              />
            ) : (
              <PiToolOutput
                key={entry.toolUseId}
                content={entry.content}
                origin={entry.origin}
                toolName={entry.toolName}
                sessionPreview={sessionOutputPreview}
              />
            )}
          </div>
        </LazyActivityDetails>
      );
    }

    case "question":
      return (
        <details open={!collapsed} className="pi-entry-collapsible">
          <summary className="pi-entry-summary">🤖 Question</summary>
          <div className="pi-entry-body">{entry.label}</div>
        </details>
      );

    case "user-input":
      return (
        <div className="pi-entry pi-entry-user">
          <span className="pi-entry-icon">👤</span>
          <span className="pi-entry-body">{entry.text}</span>
        </div>
      );

    case "initial-prompt":
      return (
        <LazyActivityDetails
          className="pi-entry-collapsible pi-entry-initial-prompt"
          summaryClassName="pi-entry-summary pi-tool-summary"
          defaultOpen={!collapsed}
          summary={
            <>
              <span className="pi-tool-icon">🚀</span>
              <strong>Initial prompt</strong>
              <span className="pi-tool-detail pi-tool-detail-text">
                {truncatePromptPreview(entry.text)}
              </span>
              <span className="pi-tool-meta">{piPromptMeta(entry.text)}</span>
            </>
          }
        >
          <div className="pi-entry-body pi-initial-prompt-body">
            <div className="pi-initial-prompt-actions">
              <span>
                Exact {entry.source === "kanban-dispatcher" ? "Kanban dispatcher" : "session"}{" "}
                prompt sent to Pi RPC{entry.runId ? ` · ${entry.runId}` : ""}.
              </span>
              <button
                className="secondary-button compact-button"
                onClick={() => void navigator.clipboard?.writeText(entry.text)}
              >
                Copy prompt
              </button>
            </div>
            <PiTextBody
              text={entry.text}
              renderMarkdown={true}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
            />
          </div>
        </LazyActivityDetails>
      );

    case "tool-call-streaming":
      return (
        <StreamingToolCallCard
          key={entry.id}
          name={entry.name}
          partialArgs={entry.partialArgs}
          origin={entry.origin}
          onInspect={onInspect}
          autoFollow={autoFollowToolContent}
          isRunning={isRunning}
          liveTimer={<LiveTimer startedAt={entry.startedAt ?? entry.ts} />}
        />
      );

    case "tool-output-streaming":
      return (
        <StreamingToolOutputEntry
          entry={entry}
          collapsed={collapsed}
          isRunning={isRunning}
          onInspect={onInspect}
          sessionOutputPreview={sessionOutputPreview}
        />
      );

    case "status":
      return (
        <div className="pi-entry pi-entry-status">
          <span className="pi-entry-body muted">{entry.status}</span>
        </div>
      );

    case "compact": {
      const canAttemptHydration =
        (entry.originalType === "text" ||
          entry.originalType === "thinking" ||
          entry.originalType === "tool-use" ||
          entry.originalType === "tool-result") &&
        Boolean(onHydrateCompactEntry) &&
        (Boolean(entry.hydrateRef) || Boolean(canHydrateCompactEntry?.(entry)));
      return (
        <LazyActivityDetails
          key={entry.id}
          className="pi-entry-collapsible pi-entry-compact"
          summaryClassName="pi-entry-summary pi-tool-summary"
          defaultOpen={!collapsed}
          onOpenChange={(open) => {
            compactOpenRef.current = open;
            if (open) {
              if (
                !entry.hydratedEntry &&
                entry.hydrateStatus !== "loading" &&
                canAttemptHydration
              ) {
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
              {messageControl}
            </>
          }
        >
          <div className="pi-entry-body pi-compact-hydration-body">
            {entry.hydratedEntry ? (
              <div className="pi-compact-hydrated-entry">
                <div className="pi-tool-result-label">Original entry</div>
                <ActivityEntry
                  entry={entry.hydratedEntry}
                  isStreaming={false}
                  collapsed={false}
                  defaultExpandedToolContent={defaultExpandedToolContent}
                  sessionOutputPreview={sessionOutputPreview}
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

    default:
      return null;
  }
});

function StreamingToolOutputEntry({
  entry,
  collapsed,
  isRunning,
  onInspect,
  sessionOutputPreview,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "tool-output-streaming" }>;
  collapsed?: boolean;
  isRunning?: boolean;
  onInspect?: () => void;
  sessionOutputPreview: boolean;
}) {
  const content = sessionOutputPreview ? (entry.sessionContent ?? entry.content) : entry.content;
  const hideEmptyBody = sessionOutputPreview && entry.sessionContent === "";
  return (
    <details open={!collapsed} className="pi-entry-collapsible pi-tool-entry">
      <summary className="pi-entry-summary pi-tool-summary pi-tool-summary-has-route">
        <span className="pi-tool-icon">↳</span>
        <strong>{entry.toolName ? `${entry.toolName} output` : "Tool output"}</strong>
        {isRunning && <LiveTimer startedAt={entry.startedAt ?? entry.ts} />}
        <ToolRouteIndicator status="streaming" onInspect={onInspect} />
      </summary>
      {!hideEmptyBody && (
        <div className="pi-entry-body pi-tool-body">
          <PiToolOutput
            key={entry.toolUseId}
            content={content}
            origin={entry.origin}
            streaming
            toolName={entry.toolName}
            sessionPreview={sessionOutputPreview}
          />
        </div>
      )}
    </details>
  );
}

// ── Live elapsed timer for pending tool calls ──
// Derives elapsed wall-clock time from the activity-owned pending start.

function LiveTimer({ startedAt }: { startedAt: number }) {
  const [now, setNow] = React.useState(() => Date.now());
  const elapsed = pendingToolElapsedSeconds(startedAt, now);

  React.useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [startedAt]);

  if (elapsed < 2) return null;
  return <span className="dimmed"> ⏱ {elapsed}s</span>;
}
