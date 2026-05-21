import React from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import Editor from "@monaco-editor/react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { DiffRenderer } from "./PiDiffRenderer";
import { isDiffContent, formatToolInput, extractStreamingPreview, truncateJson } from "../lib/pi";
import { inferLanguage } from "../parsers";

// ── Safe link component ──

export const SafeLink: Components["a"] = ({ href, children, ...rest }) => {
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
      const isEditTool =
        entry.name === "edit" || entry.name === "write" || entry.name === "replace";
      // The actual diff comes through the paired tool-result, so just show a summary here
      if (isEditTool) {
        const raw = entry.input as Record<string, unknown> | undefined;
        const editsList = Array.isArray(raw?.edits)
          ? (raw!.edits as Record<string, unknown>[])
          : raw?.edit
            ? [raw.edit as Record<string, unknown>]
            : null;
        const filePath = (raw?.file_path as string) ?? (raw?.path as string) ?? "";
        const editCount = editsList ? editsList.length : 0;
        return (
          <details className="pi-entry-collapsible" open>
            <summary className="pi-entry-summary">
              <span>🔧</span> <strong>{entry.name}:</strong>
              {filePath && <span className="dimmed"> {filePath}</span>}
              {editCount > 0 && (
                <span className="dimmed">
                  {" "}
                  ({editCount} {editCount === 1 ? "edit" : "edits"})
                </span>
              )}
            </summary>
          </details>
        );
      }
      return (
        <details className="pi-entry-collapsible" open={isPendingTool}>
          <summary className="pi-entry-summary">
            <span>🔧</span> <strong>{entry.name}:</strong>{" "}
            <span className="dimmed">
              {formatToolInput(entry.name, entry.input) || truncateJson(entry.input, 80)}
            </span>
            {isPendingTool && isRunning && <LiveTimer />}
          </summary>
          <div className="pi-entry-body">
            <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>
          </div>
        </details>
      );
    }

    case "tool-result": {
      const isDiff = isDiffContent(entry.content);
      // Use Monaco for write tool results with syntax highlighting
      const isWriteResult = entry.toolName === "write" && entry.filePath && !isDiff;
      const language = isWriteResult ? inferLanguage(entry.filePath!) : undefined;
      return (
        <details className="pi-entry-collapsible" open={!collapsed}>
          <summary className="pi-entry-summary">
            🔧 Tool Result{isDiff ? " (diff)" : ""}
            {isWriteResult ? ` (write: ${entry.filePath})` : ""}
          </summary>
          <div className="pi-entry-body">
            {isWriteResult ? (
              <Editor
                height={Math.min(400, Math.max(100, entry.content.split("\n").length * 18))}
                defaultLanguage={language}
                value={entry.content}
                theme="vs-dark"
                onMount={(editor) => {
                  const domNode = editor.getDomNode();
                  if (!domNode) return;
                  const onWheel = (e: WheelEvent) => {
                    if (editor.hasWidgetFocus()) {
                      e.preventDefault();
                      e.stopPropagation();
                      const target = editor.getScrollTop() + e.deltaY;
                      editor.setScrollTop(target);
                    }
                  };
                  const onKeyDown = (e: KeyboardEvent) => {
                    if (e.key === "Escape" && editor.hasWidgetFocus()) {
                      (domNode.querySelector("textarea") as HTMLElement)?.blur();
                    }
                  };
                  domNode.addEventListener("wheel", onWheel, { passive: false });
                  domNode.addEventListener("keydown", onKeyDown);
                }}
                options={{
                  readOnly: true,
                  minimap: { enabled: false },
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
            ) : isDiff ? (
              <DiffRenderer content={entry.content} />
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
      return (
        <details open className="pi-entry-collapsible">
          <summary className="pi-entry-summary">
            <span>🔧</span> <strong>{toolName}:</strong>{" "}
            <span className="dimmed">streaming...</span>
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
