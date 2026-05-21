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
  lastTextIdx: number;
  lastThinkingIdx: number;
  finalizedTextIdx: number;
  hideThinking?: boolean;
}

export function ActivityFeed({
  activityLog,
  isRunning,
  lastTextIdx,
  lastThinkingIdx,
  finalizedTextIdx,
  hideThinking,
}: ActivityFeedProps) {
  if (activityLog.length === 0) return null;

  const rendered: React.ReactNode[] = [];
  const skip = new Set<number>();

  // Count total non-user entries for collapse threshold
  let totalSteps = 0;
  for (const e of activityLog) {
    if (e.type !== "user-input") totalSteps++;
  }

  let stepCount = 0;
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

    // ── Streaming indicator ──
    const isStreaming =
      isRunning &&
      ((entry.type === "text" && i === lastTextIdx && i > finalizedTextIdx) ||
        (entry.type === "thinking" && i === lastThinkingIdx));

    // ── Collapse old entries ──
    const isUser = entry.type === "user-input";
    if (!isUser) stepCount++;
    const collapse = !isUser && totalSteps > 50 && stepCount <= totalSteps - 50 && !isStreaming;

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
