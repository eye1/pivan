import React from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiReadFileReference } from "./PiReadFileReference";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { formatToolResultMeta, getToolDisplayInfo } from "../lib/pi";
import { StreamingToolCallCard } from "./StreamingToolCallCard";

// ── Safe link component ──

const SafeLink: Components["a"] = ({ href, children, ...rest }) => {
  const url = String(href ?? "");
  if (url.startsWith("file://")) {
    return <span className="pi-safelink">{children}</span>;
  }
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" {...rest}>
      {children}
    </a>
  );
};

const markdownComponents: Components = { a: SafeLink };

// ── Entry props ──

export interface EntryProps {
  entry: PiRpcActivityEntry;
  isStreaming: boolean;
  collapsed?: boolean;
  isPendingTool?: boolean;
  isRunning?: boolean;
}

// ── Activity entry (memoized) ──

export const ActivityEntry = React.memo(function ActivityEntry({
  entry,
  isStreaming,
  collapsed,
  isPendingTool,
  isRunning,
}: EntryProps) {
  switch (entry.type) {
    case "text":
      if (isStreaming) {
        return (
          <details open={!collapsed} className="pi-entry-collapsible pi-entry-assistant">
            <summary className="pi-entry-summary">💬 Assistant</summary>
            <div className="pi-entry-body">
              <pre className="pi-entry-pre">{entry.delta}</pre>
            </div>
          </details>
        );
      }
      return (
        <details open={!collapsed} className="pi-entry-collapsible pi-entry-assistant">
          <summary className="pi-entry-summary">💬 Assistant</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
              {entry.delta}
            </ReactMarkdown>
          </div>
        </details>
      );

    case "thinking":
      if (isStreaming) {
        return (
          <details open={!collapsed} className="pi-entry-collapsible pi-entry-thinking">
            <summary className="pi-entry-summary">💭 Thinking</summary>
            <div className="pi-entry-body">
              <pre className="pi-entry-pre">{entry.delta}</pre>
            </div>
          </details>
        );
      }
      return (
        <details open={!collapsed} className="pi-entry-collapsible pi-entry-thinking">
          <summary className="pi-entry-summary">💭 Thinking</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
              {entry.delta}
            </ReactMarkdown>
          </div>
        </details>
      );

    case "tool-use": {
      // Tools that show editable diffs stay open; all others collapsed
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
            summaryClassName="pi-entry-summary pi-tool-summary"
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
                    <LiveTimer />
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
          open={isPendingTool}
        >
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">{toolDisplay.icon}</span>
            <strong>{toolDisplay.label}</strong>
            {toolDisplay.detail && (
              <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
                {toolDisplay.detail}
              </span>
            )}
            {isPendingTool && isRunning && <LiveTimer />}
          </summary>
          <div className="pi-entry-body pi-tool-body">
            {entry.name === "bash" && toolDisplay.detail ? (
              <pre className="pi-bash-command">$ {toolDisplay.detail}</pre>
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
      const isReadResult = entry.toolName === "read" && entry.filePath;
      const isEmptyPreviousWrite = isWriteResult && entry.diffPayload?.before === "";
      const isFileDiffResult = Boolean(
        entry.diffPayload && entry.filePath && !isEmptyPreviousWrite,
      );
      const hasFilePath = Boolean(entry.filePath);
      const resultMeta = entry.resultMeta ?? formatToolResultMeta(entry.content);
      return (
        <LazyActivityDetails
          className="pi-entry-collapsible"
          summaryClassName="pi-entry-summary pi-tool-summary"
          defaultOpen={!isFileDiffResult && !collapsed}
          lazy={isFileDiffResult}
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
              <pre className="pi-entry-pre">{entry.content}</pre>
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

    case "tool-call-streaming":
      return (
        <StreamingToolCallCard
          name={entry.name}
          partialArgs={entry.partialArgs}
          isRunning={isRunning}
          liveTimer={<LiveTimer />}
        />
      );

    case "status":
      return (
        <div className="pi-entry pi-entry-status">
          <span className="pi-entry-body muted">{entry.status}</span>
        </div>
      );

    case "compact":
      return (
        <details open={!collapsed} className="pi-entry-collapsible pi-entry-compact">
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">◦</span>
            <strong>{entry.title}</strong>
            {entry.detail ? (
              <span className="pi-tool-detail pi-tool-detail-text">{entry.detail}</span>
            ) : null}
            {entry.meta ? <span className="pi-tool-meta">{entry.meta}</span> : null}
          </summary>
        </details>
      );

    default:
      return null;
  }
});

// ── Live elapsed timer for pending tool calls ──
// Shows a live counter starting 2s after mount, ticking every second.

function LiveTimer() {
  const [elapsed, setElapsed] = React.useState(0);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const showTimer = setTimeout(() => setVisible(true), 2000);
    const tick = setInterval(() => {
      setElapsed((s) => s + 1);
    }, 1000);
    return () => {
      clearTimeout(showTimer);
      clearInterval(tick);
    };
  }, []);

  if (!visible) return null;
  return <span className="dimmed"> ⏱ {elapsed}s</span>;
}
