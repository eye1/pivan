import type { AgentDiffTab } from "../../../shared/editorTabs";
import type { EditRecord } from "../../../shared/cockpitFacts";
import { canShowAllEdits, DIFF_EDIT_WINDOW_SIZE } from "../../../shared/editWindow";
import { useEditWindow } from "../../../shared/ui/useEditWindow";
import { ReadOnlyDiffViewer } from "../../../shared/ui/ReadOnlyDiffViewer";
import { relativeTime } from "../../../utils";

export function AgentDiffViewer({
  tab,
  isActive,
  onSelectEdit,
  onShiftWindow,
}: {
  tab: AgentDiffTab;
  isActive: boolean;
  onSelectEdit: (idx: number | "total") => void;
  onShiftWindow: (delta: number) => void;
}) {
  const edits: EditRecord[] = tab.agentDiffEdits;
  const selectedEditIndex = tab.agentDiffSelectedIndex;
  const windowStart = tab.agentDiffWindowStart;
  const canShowTotalDiff = canShowAllEdits(edits);
  const { visibleEdits, olderCount, newerCount, original, modified } = useEditWindow(
    edits,
    selectedEditIndex,
    windowStart,
    { allowTotal: canShowTotalDiff },
  );
  const effectiveSelectedEditIndex =
    !canShowTotalDiff && selectedEditIndex === "total" ? edits.length - 1 : selectedEditIndex;
  const selectedEdit: EditRecord | undefined =
    effectiveSelectedEditIndex === "total"
      ? edits[edits.length - 1]
      : typeof effectiveSelectedEditIndex === "number"
        ? edits[effectiveSelectedEditIndex]
        : undefined;
  const usePiToolHunkDiff = selectedEdit?.source === "pi-rpc-tool-result-diff";

  if (!isActive) {
    return <div className="agent-diff-viewer agent-diff-viewer--inactive" />;
  }

  return (
    <div className="agent-diff-viewer">
      <div className="agent-diff-edit-tabs">
        {olderCount > 0 && (
          <button
            className="agent-diff-overflow"
            onClick={() => onShiftWindow(-DIFF_EDIT_WINDOW_SIZE)}
          >
            ◄ +{olderCount} older
          </button>
        )}
        {visibleEdits.map((e, i) => {
          const absIdx = windowStart + i;
          return (
            <button
              key={absIdx}
              className={`agent-diff-edit-tab${selectedEditIndex === absIdx ? " active" : ""}`}
              onClick={() => onSelectEdit(absIdx)}
            >
              edit {absIdx + 1} · {relativeTime(e.ts)}
            </button>
          );
        })}
        {newerCount > 0 && (
          <button
            className="agent-diff-overflow"
            onClick={() => onShiftWindow(DIFF_EDIT_WINDOW_SIZE)}
          >
            +{newerCount} newer ►
          </button>
        )}
        {edits.length > 1 && canShowTotalDiff && (
          <button
            className={`agent-diff-edit-tab total${selectedEditIndex === "total" ? " active" : ""}`}
            onClick={() => onSelectEdit("total")}
          >
            All edits
          </button>
        )}
      </div>
      <div className="editor-pane diff-editor-pane">
        <ReadOnlyDiffViewer
          key={`agent-diff:${tab.id}:${String(effectiveSelectedEditIndex)}`}
          original={original}
          modified={modified}
          splitView
          className={usePiToolHunkDiff ? "pi-tool-diff-agent" : undefined}
          testId={usePiToolHunkDiff ? "pi-tool-diff-agent" : "agent-read-only-diff-viewer"}
          hunkDiffPayload={
            usePiToolHunkDiff && selectedEdit
              ? {
                  before: selectedEdit.before,
                  after: selectedEdit.after,
                  source: selectedEdit.source,
                  toolCallId: selectedEdit.toolCallId,
                  toolName: selectedEdit.toolName,
                  hunks: selectedEdit.hunks ?? [],
                }
              : undefined
          }
        />
      </div>
    </div>
  );
}
