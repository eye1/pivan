import type React from "react";
import Editor from "@monaco-editor/react";
import { EditDiffViewer } from "./PiEditDiffViewer";
import { getToolDisplayInfo } from "../lib/pi";
import { parseStreamingToolArgs } from "../lib/piStreamingToolArgs";
import { useMonacoWheelCapture } from "../hooks/useMonacoWheelCapture";
import { inferLanguage } from "../parsers";

const STREAMING_EDITOR_OPTIONS = {
  readOnly: true,
  minimap: { enabled: false },
  wordWrap: "on" as const,
  scrollbar: {
    verticalScrollbarSize: 6,
    horizontalScrollbarSize: 6,
    useShadows: false,
    handleMouseWheel: false,
  },
  overviewRulerLanes: 0,
  hideCursorInOverviewRuler: true,
  fontSize: 12,
  lineNumbers: "on" as const,
  folding: false,
  automaticLayout: true,
  scrollBeyondLastLine: false,
};

interface StreamingToolCallCardProps {
  name: string;
  partialArgs: string;
  isRunning?: boolean;
  liveTimer: React.ReactNode;
}

function previewHeight(content: string): number {
  const lines = content ? content.split("\n").length : 1;
  return Math.min(180, Math.max(90, lines * 18 + 24));
}

function compactPreview(text: string): string {
  if (text.length <= 500) return text;
  return `${text.slice(0, 500)}…`;
}

export function StreamingToolCallCard({
  name,
  partialArgs,
  isRunning,
  liveTimer,
}: StreamingToolCallCardProps) {
  const attachMonacoCapture = useMonacoWheelCapture();
  const summary = parseStreamingToolArgs(name, partialArgs);
  const displayName = name || (summary.kind === "fallback" ? "tool" : summary.kind);
  const toolDisplay = getToolDisplayInfo(displayName, summary.parsed ?? partialArgs);
  const path = summary.path;
  const editInput = { path, edits: summary.edits };
  const metaLabel =
    summary.kind === "edit" && summary.edits.length > 0
      ? `${summary.edits.length} ${summary.edits.length === 1 ? "edit" : "edits"} · streaming…`
      : "streaming…";

  return (
    <details open className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}`}>
      <summary className="pi-entry-summary pi-tool-summary">
        <span className="pi-tool-icon">{toolDisplay.icon}</span>
        <strong>{toolDisplay.label}</strong>
        {path && <span className="pi-tool-detail pi-tool-detail-path">{path}</span>}
        <span className="pi-tool-meta">{metaLabel}</span>
        {isRunning ? liveTimer : null}
      </summary>
      <div className="pi-entry-body pi-tool-body">
        {summary.kind === "bash" ? (
          <pre className="pi-bash-command">$ {summary.command || summary.preview}</pre>
        ) : summary.kind === "write" ? (
          summary.content ? (
            <Editor
              height={previewHeight(summary.content)}
              defaultLanguage={inferLanguage(path)}
              value={summary.content}
              theme="vs-dark"
              onMount={attachMonacoCapture}
              options={STREAMING_EDITOR_OPTIONS}
            />
          ) : (
            <div className="pi-entry pi-entry-status">
              <span className="pi-entry-body muted">
                Preparing write{path ? ` for ${path}` : ""}…
              </span>
            </div>
          )
        ) : summary.kind === "edit" ? (
          summary.edits.length > 0 ? (
            <EditDiffViewer input={editInput} filePath={path} />
          ) : (
            <div className="pi-entry pi-entry-status">
              <span className="pi-entry-body muted">
                Preparing edit{path ? ` for ${path}` : ""}…
              </span>
            </div>
          )
        ) : summary.kind === "read" && path ? (
          <div className="pi-entry pi-entry-status">
            <span className="pi-entry-body muted">Reading {path}…</span>
          </div>
        ) : (
          <pre className="pi-entry-pre muted">{compactPreview(summary.preview)}</pre>
        )}
      </div>
    </details>
  );
}
