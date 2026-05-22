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
import { DiffRenderer } from "./PiDiffRenderer";
import { EditDiffViewer } from "./PiEditDiffViewer";
import { isDiffContent, formatToolInput, truncateJson } from "../lib/pi";
import { inferLanguage } from "../parsers";

interface ActivityFeedProps {
  activityLog: PiRpcActivityEntry[];
  isRunning: boolean;
  hideThinking?: boolean;
}

export function ActivityFeed({ activityLog, isRunning, hideThinking }: ActivityFeedProps) {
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
        editDiff?: string;
      };
      const resultIdx = activityLog.findIndex(
        (e, j) => j > i && e.type === "tool-result" && e.toolUseId === tu.id && !skip.has(j),
      );
      if (resultIdx !== -1) {
        skip.add(resultIdx);
        const tr = activityLog[resultIdx] as PiRpcActivityEntry & {
          content: string;
          isError: boolean;
        };
        const isDiff = isDiffContent(tr.content);
        const isEditTool = tu.name === "edit";
        const isWriteTool = tu.name === "write";
        const editDiffRaw = tu.editDiff as string | undefined;
        rendered.push(
          <details key={i} className="pi-entry-collapsible" open={isEditTool || isWriteTool}>
            <summary className="pi-entry-summary">
              <span>🔧</span> <strong>{tu.name}:</strong>{" "}
              <span className="dimmed">
                {formatToolInput(tu.name, tu.input) || truncateJson(tu.input, 80)}
              </span>
            </summary>
            <div className="pi-entry-body">
              {isWriteTool && tu.input ? (
                <Editor
                  height={Math.min(
                    400,
                    Math.max(
                      100,
                      (((tu.input as Record<string, unknown>).content as string) || "").split("\n")
                        .length * 18,
                    ),
                  )}
                  defaultLanguage={inferLanguage(
                    ((tu.input as Record<string, unknown>).file_path as string) ??
                      ((tu.input as Record<string, unknown>).path as string) ??
                      "",
                  )}
                  value={((tu.input as Record<string, unknown>).content as string) || ""}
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
              ) : editDiffRaw ? (
                <EditDiffViewer diffText={editDiffRaw} filePath="" />
              ) : isDiff ? (
                <DiffRenderer content={tr.content} />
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
      isRunning && isInLatestTurn && (entry.type === "text" || entry.type === "thinking");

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
