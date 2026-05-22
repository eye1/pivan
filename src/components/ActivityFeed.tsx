/**
 * ActivityFeed — renders the Pi session activity log.
 * Extracted from PiHarnessPanel's inline IIFE (T098).
 * Handles tool-use/tool-result pairing, collapse logic,
 * streaming indicators, and special-case rendering for edit/write tools.
 */
import React from "react";
import Editor from "@monaco-editor/react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { ActivityEntry } from "./PiActivityEntry";
import { EditDiffViewer } from "./PiEditDiffViewer";
import { formatToolInput, formatToolResultMeta, getToolDisplayInfo, truncateJson } from "../lib/pi";
import { inferLanguage } from "../parsers";
import { useMonacoWheelCapture } from "../hooks/useMonacoWheelCapture";

/** Shared Monaco read-only options used by write/edit renderers. */
const READONLY_EDITOR_OPTIONS = {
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
  lineNumbers: "off" as const,
  folding: false,
  automaticLayout: true,
  scrollBeyondLastLine: false,
};

interface ActivityFeedProps {
  activityLog: PiRpcActivityEntry[];
  isRunning: boolean;
  hideThinking?: boolean;
}

export function ActivityFeed({ activityLog, isRunning, hideThinking }: ActivityFeedProps) {
  const attachMonacoCapture = useMonacoWheelCapture();

  if (activityLog.length === 0) return null;

  const rendered: React.ReactNode[] = [];
  const skip = new Set<number>();

  let latestUserInputIdx = -1;
  for (let i = activityLog.length - 1; i >= 0; i--) {
    if (activityLog[i].type === "user-input") {
      latestUserInputIdx = i;
      break;
    }
  }
  const currentTurnStartIdx = latestUserInputIdx === -1 ? 0 : latestUserInputIdx;

  const visibleNonUserIndexes: number[] = [];
  const preScanSkip = new Set<number>();
  for (let i = 0; i < activityLog.length; i++) {
    if (preScanSkip.has(i)) continue;
    const entry = activityLog[i];
    if (entry.type === "thinking" && hideThinking) continue;
    if (entry.type === "tool-use" && "id" in entry) {
      const resultIdx = activityLog.findIndex(
        (e, j) =>
          j > i && e.type === "tool-result" && e.toolUseId === entry.id && !preScanSkip.has(j),
      );
      if (resultIdx !== -1) {
        preScanSkip.add(resultIdx);
      }
    }
    if (entry.type !== "user-input") {
      visibleNonUserIndexes.push(i);
    }
  }
  const recentVisibleNonUserIndexes = new Set(visibleNonUserIndexes.slice(-30));

  for (let i = 0; i < activityLog.length; i++) {
    if (skip.has(i)) continue;
    const entry = activityLog[i];

    // ── Tool-use + tool-result pairing ──
    if (entry.type === "tool-use" && "id" in entry) {
      const tu = entry as PiRpcActivityEntry & {
        id: string;
        name: string;
        input: unknown;
      };
      const resultIdx = activityLog.findIndex(
        (e, j) => j > i && e.type === "tool-result" && e.toolUseId === tu.id && !skip.has(j),
      );
      if (resultIdx !== -1) {
        skip.add(resultIdx);
        const tr = activityLog[resultIdx] as Extract<PiRpcActivityEntry, { type: "tool-result" }>;
        const isEditTool = tu.name === "edit";
        const isWriteTool = tu.name === "write";
        const isReadTool = tu.name === "read";
        const isBashTool = tu.name === "bash";
        const toolInput = tu.input as Record<string, unknown>;
        const toolFilePath = (toolInput?.file_path as string) ?? (toolInput?.path as string) ?? "";
        const toolDisplay = getToolDisplayInfo(tu.name, tu.input);
        const toolDetail =
          toolDisplay.detail || formatToolInput(tu.name, tu.input) || truncateJson(tu.input, 80);
        const resultMeta = formatToolResultMeta(tr.content);
        const isEmptyPreviousWrite = isWriteTool && tr.diffPayload?.before === "";
        rendered.push(
          <details
            key={i}
            className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}${tr.isError ? " pi-tool-error" : ""}`}
            open={isEditTool || isWriteTool}
          >
            <summary className="pi-entry-summary pi-tool-summary">
              <span className="pi-tool-icon">{toolDisplay.icon}</span>
              <strong>{toolDisplay.label}</strong>
              {toolDetail && (
                <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
                  {toolDetail}
                </span>
              )}
              <span className="pi-tool-meta">{tr.isError ? "error" : resultMeta}</span>
            </summary>
            <div className="pi-entry-body pi-tool-body">
              {isEmptyPreviousWrite && tr.diffPayload ? (
                <Editor
                  height={Math.min(
                    400,
                    Math.max(100, tr.diffPayload.after.split("\n").length * 18),
                  )}
                  defaultLanguage={inferLanguage(toolFilePath)}
                  value={tr.diffPayload.after}
                  theme="vs-dark"
                  onMount={attachMonacoCapture}
                  options={READONLY_EDITOR_OPTIONS}
                />
              ) : (isEditTool || isWriteTool) && tu.input && tr.diffPayload ? (
                <EditDiffViewer
                  input={tu.input}
                  filePath={toolFilePath}
                  diffPayload={tr.diffPayload}
                />
              ) : isWriteTool && tu.input ? (
                <Editor
                  height={Math.min(
                    400,
                    Math.max(100, ((toolInput.content as string) || "").split("\n").length * 18),
                  )}
                  defaultLanguage={inferLanguage(toolFilePath)}
                  value={(toolInput.content as string) || ""}
                  theme="vs-dark"
                  onMount={attachMonacoCapture}
                  options={READONLY_EDITOR_OPTIONS}
                />
              ) : isReadTool ? (
                <Editor
                  height={Math.min(400, Math.max(100, tr.content.split("\n").length * 18))}
                  defaultLanguage={inferLanguage(toolFilePath)}
                  value={tr.content}
                  theme="vs-dark"
                  onMount={attachMonacoCapture}
                  options={READONLY_EDITOR_OPTIONS}
                />
              ) : isEditTool && tu.input ? (
                <EditDiffViewer input={tu.input} filePath={toolFilePath} />
              ) : isBashTool ? (
                <div className="pi-bash-result">
                  {toolDetail && <pre className="pi-bash-command">$ {toolDetail}</pre>}
                  <div className="pi-tool-result-label">Result · {resultMeta}</div>
                  <pre className="pi-entry-pre">{tr.content}</pre>
                </div>
              ) : (
                <pre className="pi-entry-pre">{tr.content}</pre>
              )}
            </div>
          </details>,
        );
        continue;
      }
    }

    // ── Hide thinking if setting enabled ──
    if (entry.type === "thinking" && hideThinking) continue;

    const isUser = entry.type === "user-input";
    const isInLatestTurn = i >= currentTurnStartIdx;

    // Keep current-turn text/thinking in raw <pre> mode for the whole turn.
    const isStreaming =
      isRunning &&
      isInLatestTurn &&
      (entry.type === "text" || (entry.type === "thinking" && !entry.complete));

    // Keep the latest turn open, and keep roughly the latest 30 visible
    // non-user entries open across turn boundaries before collapsing backlog.
    const collapse =
      !isUser && !isInLatestTurn && !recentVisibleNonUserIndexes.has(i) && !isStreaming;

    // ── Pending tool detection (only when session is running) ──
    const isPendingTool =
      isRunning &&
      entry.type === "tool-use" &&
      "id" in entry &&
      !activityLog.some((e, j) => j > i && e.type === "tool-result" && e.toolUseId === entry.id);

    rendered.push(
      <ActivityEntry
        key={i}
        entry={entry}
        isStreaming={isStreaming}
        collapsed={collapse}
        isPendingTool={isPendingTool}
        isRunning={isRunning}
      />,
    );
  }
  return <>{rendered}</>;
}
