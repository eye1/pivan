import React from "react";
import ReactMarkdown, { Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { DiffRenderer } from "./PiDiffRenderer";
import { isDiffContent } from "../lib/piHarnessPanelUtils";
import { truncateJson } from "../lib/piHarnessPanelUtils";

// ── Safe link component ──

export const SafeLink: Components["a"] = ({ href, children, ...rest }) => {
  const url = String(href ?? "");
  if (url.startsWith("file://")) {
    return <span className="pi-safelink">{children}</span>;
  }
  return <a href={url} target="_blank" rel="noopener noreferrer" {...rest}>{children}</a>;
};

export const markdownComponents: Components = { a: SafeLink };

// ── Entry props ──

export interface EntryProps {
  entry: PiRpcActivityEntry;
  isStreaming: boolean;
  thinkingCollapsed?: boolean;
}

// ── Activity entry (memoized) ──

export const ActivityEntry = React.memo(function ActivityEntry({
  entry,
  isStreaming,
  thinkingCollapsed,
}: EntryProps) {
  switch (entry.type) {
    case "text":
      if (isStreaming) {
        return (
          <details open className="pi-entry-collapsible pi-entry-assistant">
            <summary className="pi-entry-summary">💬 Assistant</summary>
            <div className="pi-entry-body"><pre className="pi-entry-pre">{entry.delta}</pre></div>
          </details>
        );
      }
      return (
        <details open className="pi-entry-collapsible pi-entry-assistant">
          <summary className="pi-entry-summary">💬 Assistant</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{entry.delta}</ReactMarkdown>
          </div>
        </details>
      );


    case "thinking":
      if (isStreaming) {
        return (
          <details open={!thinkingCollapsed} className="pi-entry-collapsible pi-entry-thinking">
            <summary className="pi-entry-summary">💭 Thinking</summary>
            <div className="pi-entry-body"><pre className="pi-entry-pre">{entry.delta}</pre></div>
          </details>
        );
      }
      return (
        <details open={!thinkingCollapsed} className="pi-entry-collapsible pi-entry-thinking">
          <summary className="pi-entry-summary">💭 Thinking</summary>
          <div className="pi-entry-body pi-entry-markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{entry.delta}</ReactMarkdown>
          </div>
        </details>
      );

    case "tool-use": {
      // Tools that show editable diffs stay open; all others collapsed
      const isEditTool = entry.name === "edit" || entry.name === "write" || entry.name === "replace";
      // The actual diff comes through the paired tool-result, so just show a summary here
      if (isEditTool) {
        const raw = entry.input as Record<string, unknown> | undefined;
        const editsList = Array.isArray(raw?.edits) ? raw!.edits as Record<string, unknown>[] : raw?.edit ? [raw.edit as Record<string, unknown>] : null;
        const filePath = (raw?.file_path as string) ?? (raw?.path as string) ?? "";
        const editCount = editsList ? editsList.length : 0;
        return (
          <details className="pi-entry-collapsible" open>
            <summary className="pi-entry-summary">
              <span>🔧</span> <strong>{entry.name}</strong>
              {filePath && <span className="dimmed"> {filePath}</span>}
              {editCount > 0 && <span className="dimmed"> ({editCount} {editCount === 1 ? "edit" : "edits"})</span>}
            </summary>
          </details>
        );
      }
      return (
        <details className="pi-entry-collapsible">
          <summary className="pi-entry-summary">
            <span>🔧</span> <strong>{entry.name}</strong>{" "}
            <span className="dimmed">{truncateJson(entry.input, 100)}</span>
          </summary>
          <div className="pi-entry-body">
            <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>
          </div>
        </details>
      );
    }

    case "tool-result": {
      const isDiff = isDiffContent(entry.content);
      return (
        <details className="pi-entry-collapsible">
          <summary className="pi-entry-summary">
            🔧 Tool Result{isDiff ? " (diff)" : ""}
          </summary>
          <div className="pi-entry-body">
            {isDiff ? <DiffRenderer content={entry.content} /> : <pre className="pi-entry-pre">{entry.content}</pre>}
          </div>
        </details>
      );
    }

    case "question":
      return (
        <details open className="pi-entry-collapsible">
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
