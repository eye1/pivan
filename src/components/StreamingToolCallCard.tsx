import type React from "react";
import { PiCodePreview } from "./PiStaticDiffViewer";
import { getToolDisplayInfo } from "../lib/pi";
import { parseStreamingToolArgs } from "../lib/piStreamingToolArgs";

interface StreamingToolCallCardProps {
  name: string;
  partialArgs: string;
  isRunning?: boolean;
  liveTimer: React.ReactNode;
  defaultOpen?: boolean;
}

function compactPreview(text: string): string {
  if (text.length <= 500) return text;
  return `${text.slice(0, 500)}…`;
}

function decodeJsonStringFragment(value: string): string {
  const closed = value.endsWith('"');
  const candidate = closed ? value : `${value}"`;
  try {
    return JSON.parse(candidate) as string;
  } catch {
    return value
      .replace(/\\n/g, "\n")
      .replace(/\\t/g, "\t")
      .replace(/\\r/g, "\r")
      .replace(/\\"/g, '"')
      .replace(/\\\\/g, "\\");
  }
}

function extractStreamingPath(raw: string): string {
  const match = raw.match(/"(?:path|file_path|filePath)"\s*:\s*"((?:[^"\\]|\\.)*)"?/);
  if (!match) return "";
  return decodeJsonStringFragment(`"${match[1]}${match[0].endsWith('"') ? '"' : ""}`);
}

export function StreamingToolCallCard({
  name,
  partialArgs,
  isRunning,
  liveTimer,
  defaultOpen = true,
}: StreamingToolCallCardProps) {
  const isStreamingEdit = name === "edit";
  const summary = isStreamingEdit ? null : parseStreamingToolArgs(name, partialArgs);
  const displayName = name || (summary?.kind === "fallback" ? "tool" : (summary?.kind ?? "tool"));
  const path = isStreamingEdit ? extractStreamingPath(partialArgs) : (summary?.path ?? "");
  const toolDisplay = getToolDisplayInfo(
    displayName,
    path ? { path } : (summary?.parsed ?? partialArgs),
  );
  const metaLabel = isStreamingEdit ? "plain text · streaming…" : "streaming…";

  return (
    <details
      open={defaultOpen ? true : undefined}
      className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}`}
    >
      <summary className="pi-entry-summary pi-tool-summary">
        <span className="pi-tool-icon">{toolDisplay.icon}</span>
        <strong>{toolDisplay.label}</strong>
        {path && <span className="pi-tool-detail pi-tool-detail-path">{path}</span>}
        <span className="pi-tool-meta">{metaLabel}</span>
        {isRunning ? liveTimer : null}
      </summary>
      <div className="pi-entry-body pi-tool-body">
        {isStreamingEdit ? (
          <pre className="pi-entry-pre muted">
            {compactPreview(partialArgs || "Preparing edit…")}
          </pre>
        ) : summary?.kind === "bash" ? (
          <pre className="pi-bash-command">$ {summary.command || summary.preview}</pre>
        ) : summary?.kind === "write" ? (
          summary.content ? (
            <PiCodePreview
              content={summary.content}
              filePath={path}
              maxChars={8_000}
              autoFollow={isRunning}
            />
          ) : (
            <div className="pi-entry pi-entry-status">
              <span className="pi-entry-body muted">
                Preparing write{path ? ` for ${path}` : ""}…
              </span>
            </div>
          )
        ) : summary?.kind === "read" && path ? (
          <div className="pi-entry pi-entry-status">
            <span className="pi-entry-body muted">Reading {path}…</span>
          </div>
        ) : (
          <pre className="pi-entry-pre muted">
            {compactPreview(summary?.preview ?? partialArgs)}
          </pre>
        )}
      </div>
    </details>
  );
}
