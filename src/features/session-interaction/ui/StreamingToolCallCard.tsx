import type React from "react";
import type { ToolLogOrigin } from "../../../shared/toolLogOrigin";
import { ToolLogText } from "./ToolLogText";
import { ToolRouteIndicator } from "../../../components/ToolRouteIndicator";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { getToolDisplayInfo } from "../../../shared/pi";
import { parseStreamingToolArgs } from "../../../lib/piStreamingToolArgs";

interface StreamingToolCallCardProps {
  name: string;
  partialArgs: string;
  origin?: ToolLogOrigin;
  isRunning?: boolean;
  liveTimer: React.ReactNode;
  onInspect?: () => void;
  autoFollow?: boolean;
}

function compactPreview(text: string): string {
  if (text.length <= 500) return text;
  return `${text.slice(0, 500)}…`;
}

export function StreamingToolCallCard({
  name,
  partialArgs,
  origin,
  isRunning,
  liveTimer,
  onInspect,
  autoFollow = true,
}: StreamingToolCallCardProps) {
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
      <summary className="pi-entry-summary pi-tool-summary pi-tool-summary-has-route">
        <span className="pi-tool-icon">{toolDisplay.icon}</span>
        <strong>{toolDisplay.label}</strong>
        {path && <span className="pi-tool-detail pi-tool-detail-path">{path}</span>}
        <span className="pi-tool-meta">{metaLabel}</span>
        {isRunning ? liveTimer : null}
        <ToolRouteIndicator status="streaming" onInspect={onInspect} />
      </summary>
      <div className="pi-entry-body pi-tool-body">
        {summary.kind === "bash" ? (
          <pre className="pi-bash-command">
            ${" "}
            <ToolLogText
              text={summary.command || summary.preview}
              mode="input"
              origin={origin}
              streaming
            />
          </pre>
        ) : summary.kind === "write" ? (
          summary.content ? (
            <PiCodePreview
              content={summary.content}
              filePath={path}
              maxChars={8_000}
              autoFollow={autoFollow && isRunning}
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
            <PiStaticDiffViewer
              input={editInput}
              filePath={path}
              autoFollow={autoFollow && isRunning}
            />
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
