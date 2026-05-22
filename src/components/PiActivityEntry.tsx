import React from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import Editor from "@monaco-editor/react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { EditDiffViewer } from "./PiEditDiffViewer";
import { extractStreamingPreview, formatToolResultMeta, getToolDisplayInfo } from "../lib/pi";
import { inferLanguage } from "../parsers";
import { useMonacoWheelCapture } from "../hooks/useMonacoWheelCapture";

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
  const attachMonacoCapture = useMonacoWheelCapture();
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
          <details className="pi-entry-collapsible pi-tool-entry" open>
            <summary className="pi-entry-summary pi-tool-summary">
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
            </summary>
            <div className="pi-entry-body pi-tool-body">
              {entry.name === "write" ? (
                <Editor
                  height={Math.min(240, Math.max(100, content.split("\n").length * 18))}
                  defaultLanguage={inferLanguage(filePath)}
                  value={content}
                  theme="vs-dark"
                  onMount={attachMonacoCapture}
                  options={{
                    readOnly: true,
                    minimap: { enabled: false },
                    wordWrap: "on",
                    scrollbar: {
                      verticalScrollbarSize: 6,
                      horizontalScrollbarSize: 6,
                      useShadows: false,
                      handleMouseWheel: false,
                    },
                    overviewRulerLanes: 0,
                    hideCursorInOverviewRuler: true,
                    fontSize: 12,
                    lineNumbers: "on",
                    folding: false,
                    automaticLayout: true,
                    scrollBeyondLastLine: false,
                  }}
                />
              ) : (
                <EditDiffViewer input={entry.input} filePath={filePath} />
              )}
            </div>
          </details>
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
      // Use Monaco for file-backed tool results with syntax highlighting/diffs.
      const isWriteResult = entry.toolName === "write" && entry.filePath;
      const isFileDiffResult = Boolean(entry.diffPayload && entry.filePath);
      const language = isWriteResult ? inferLanguage(entry.filePath!) : undefined;
      return (
        <details className="pi-entry-collapsible" open={!collapsed}>
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">{isWriteResult ? "✍️" : "🔧"}</span>
            <strong>{isWriteResult ? "Write result" : "Tool result"}</strong>
            {isWriteResult && (
              <span className="pi-tool-detail pi-tool-detail-path">{entry.filePath}</span>
            )}
            <span className="pi-tool-meta">
              {entry.isError ? "error" : formatToolResultMeta(entry.content)}
            </span>
          </summary>
          <div className="pi-entry-body">
            {isFileDiffResult ? (
              <EditDiffViewer
                input={{}}
                filePath={entry.filePath!}
                diffPayload={entry.diffPayload}
              />
            ) : isWriteResult ? (
              <Editor
                height={Math.min(400, Math.max(100, entry.content.split("\n").length * 18))}
                defaultLanguage={language}
                value={entry.content}
                theme="vs-dark"
                onMount={attachMonacoCapture}
                options={{
                  readOnly: true,
                  minimap: { enabled: false },
                  wordWrap: "on",
                  scrollbar: {
                    verticalScrollbarSize: 6,
                    horizontalScrollbarSize: 6,
                    useShadows: false,
                    handleMouseWheel: false,
                  },
                  overviewRulerLanes: 0,
                  hideCursorInOverviewRuler: true,
                  fontSize: 12,
                  lineNumbers: "off",
                  folding: false,
                  automaticLayout: true,
                  scrollBeyondLastLine: false,
                }}
              />
            ) : (
              <pre className="pi-entry-pre">{entry.content}</pre>
            )}
          </div>
        </details>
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

    case "tool-call-streaming": {
      // Show plain-text preview of the streaming tool call args.
      // Try to extract the "content" field from the partial args JSON.
      const partialText = extractStreamingPreview(entry.partialArgs);
      const toolName = entry.name || "tool";
      const toolDisplay = getToolDisplayInfo(toolName, entry.partialArgs);
      return (
        <details open className="pi-entry-collapsible">
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">{toolDisplay.icon}</span>
            <strong>{toolDisplay.label}</strong>
            <span className="pi-tool-detail pi-tool-detail-text">streaming...</span>
            {isRunning && <LiveTimer />}
          </summary>
          <div className="pi-entry-body">
            <pre className="pi-entry-pre">{partialText}</pre>
          </div>
        </details>
      );
    }

    case "status":
      return (
        <div className="pi-entry pi-entry-status">
          <span className="pi-entry-body muted">{entry.status}</span>
        </div>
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
