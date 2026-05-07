import { useEffect, useMemo, useRef, useState } from "react";
import { DiffEditor } from "@monaco-editor/react";
import type { CockpitDiffSelection, CockpitTurn } from "./types";
import { inferLanguage } from "./parsers";
import { relativeTime, workspaceRelativePath } from "./utils";
import { EmptyState } from "./components";

import { DIFF_EDIT_WINDOW_SIZE, computeEditWindow } from "./agentDiffWindow";

// ---------------------------------------------------------------------------
// Diff model key + path helpers
// ---------------------------------------------------------------------------

export function cockpitDiffKey(turnId: string, editIdx: number | "total", path: string): string {
  return `${turnId}:${String(editIdx)}:${path}`;
}

export function cockpitDiffModelPaths(turnId: string, editIdx: number | "total", path: string) {
  const segment = `${turnId}/${String(editIdx)}/${path}`;
  return {
    originalModelPath: `cockpit-original://${segment}`,
    modifiedModelPath: `cockpit-modified://${segment}`,
  };
}

// ---------------------------------------------------------------------------
// CockpitDiffPane
// ---------------------------------------------------------------------------

export function CockpitDiffPane({
  selection,
  turns,
}: {
  selection: CockpitDiffSelection | null;
  turns: CockpitTurn[];
}) {
  const selectedFile = useMemo(() => {
    if (!selection) return null;
    const turn = turns.find((candidate) => candidate.turnId === selection.turnId);
    const file = turn?.files[selection.path];
    return turn && file ? { turn, file } : null;
  }, [selection, turns]);
  const edits = selectedFile?.file.edits ?? [];
  const [selectedEditIdx, setSelectedEditIdx] = useState<number | "total">(0);
  const [windowStart, setWindowStart] = useState(0);
  const prevEditKeyRef = useRef<string>("");

  useEffect(() => {
    const key = `${selection?.turnId ?? "none"}:${selection?.path ?? "none"}:${edits.length}`;
    if (key === prevEditKeyRef.current) return;
    prevEditKeyRef.current = key;
    setSelectedEditIdx(edits.length > 1 ? "total" : 0);
    setWindowStart(Math.max(0, edits.length - DIFF_EDIT_WINDOW_SIZE));
  }, [selection?.path, selection?.turnId, edits.length]);

  if (!selection || !selectedFile) {
    return <EmptyState title="Pick a file" body="Select a file from a turn to inspect its diff here." />;
  }

  if (edits.length === 0) {
    return <EmptyState title="No inline diff" body="This file was captured as touched, but no before/after diff payload is available for the selected turn." />;
  }

  const { visibleEdits, olderCount, newerCount } = computeEditWindow(edits, windowStart);
  const original = selectedEditIdx === "total" ? (edits[0]?.before ?? "") : (edits[selectedEditIdx as number]?.before ?? "");
  const modified = selectedEditIdx === "total" ? (edits[edits.length - 1]?.after ?? "") : (edits[selectedEditIdx as number]?.after ?? "");

  return (
    <div className="task-cockpit-diff-pane">
      <div className="task-cockpit-diff-meta">
        <div>
          <div className="task-cockpit-diff-title">{selectedFile.file.path.split("/").pop() ?? selectedFile.file.path}</div>
          <div className="task-cockpit-diff-subtitle">{workspaceRelativePath(selectedFile.file.path, null)} · turn {formatTurnClock(selectedFile.turn.startedTs)}</div>
        </div>
      </div>
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 ? (
          <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.max(0, windowStart - DIFF_EDIT_WINDOW_SIZE))}>
            ◄ +{olderCount} older
          </button>
        ) : null}
        {visibleEdits.map((edit, index) => {
          const absoluteIndex = windowStart + index;
          return (
            <button
              key={absoluteIndex}
              className={`agent-diff-edit-tab${selectedEditIdx === absoluteIndex ? " active" : ""}`}
              onClick={() => setSelectedEditIdx(absoluteIndex)}
            >
              edit {absoluteIndex + 1} · {relativeTime(edit.ts)}
            </button>
          );
        })}
        {newerCount > 0 ? (
          <button className="agent-diff-overflow" onClick={() => setWindowStart(Math.min(Math.max(0, edits.length - DIFF_EDIT_WINDOW_SIZE), windowStart + DIFF_EDIT_WINDOW_SIZE))}>
            +{newerCount} newer ►
          </button>
        ) : null}
        {edits.length > 1 ? (
          <button className={`agent-diff-edit-tab total${selectedEditIdx === "total" ? " active" : ""}`} onClick={() => setSelectedEditIdx("total")}>
            ∑ total
          </button>
        ) : null}
      </div>
      <div className="editor-pane diff-editor-pane">
        <DiffEditor
          key={cockpitDiffKey(selection.turnId, selectedEditIdx, selection.path)}
          height="100%"
          original={original}
          modified={modified}
          {...cockpitDiffModelPaths(selection.turnId, selectedEditIdx, selection.path)}
          language={inferLanguage(selectedFile.file.path)}
          theme="vs-dark"
          options={{
            readOnly: true,
            renderSideBySide: false,
            hideUnchangedRegions: { enabled: true, minimumLineCount: 1, contextLineCount: 3 },
            minimap: { enabled: false },
            scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6, useShadows: false },
            overviewRulerLanes: 0,
            hideCursorInOverviewRuler: true,
            fontSize: 13,
            automaticLayout: true,
          }}
        />
      </div>
    </div>
  );
}

function formatTurnClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}
