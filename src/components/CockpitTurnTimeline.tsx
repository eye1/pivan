import type { CockpitDiffSelection, CockpitTurn, EditRecord } from "../types";
import { formatTurnClock, relativeTime } from "../utils";
import { EmptyState } from "../sharedComponents";
import { getTurnFiles } from "../lib/cockpit";

// CockpitTurnTimeline

function editHunkSummary(edits: EditRecord[]): string | null {
  const hunks = edits.flatMap((edit) => edit.hunks ?? []);
  if (hunks.length === 0) return null;
  const firstExact = hunks.find((hunk) => hunk.beforeStartLine !== null);
  const lineLabel = firstExact
    ? ` · L${firstExact.beforeStartLine}${
        firstExact.beforeEndLine && firstExact.beforeEndLine !== firstExact.beforeStartLine
          ? `–${firstExact.beforeEndLine}`
          : ""
      }`
    : "";
  return `${hunks.length} hunk${hunks.length === 1 ? "" : "s"}${lineLabel}`;
}

function shouldShowPromptPreview(promptPreview: string | null): boolean {
  if (!promptPreview) return false;
  const normalized = promptPreview.trim().toLowerCase();
  return (
    normalized.length > 0 && normalized !== "agent started" && normalized !== "resuming after retry"
  );
}

export function CockpitTurnTimeline({
  turns,
  selected,
  onSelect,
  onRevealFile,
  onOpenAgentDiffTab,
}: {
  turns: CockpitTurn[];
  selected: CockpitDiffSelection | null;
  onSelect: (selection: CockpitDiffSelection) => void;
  onRevealFile: (path: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
}) {
  if (turns.length === 0) {
    return (
      <EmptyState
        title="No reviewable turns yet"
        body="Run the agent in this terminal session until file diffs are captured to populate reviewable turns."
      />
    );
  }

  return (
    <div className="task-cockpit-timeline-list">
      {turns.map((turn, index) => {
        const files = getTurnFiles(turn);
        const displayTurnNumber = turns.length - index;
        return (
          <article key={turn.turnId} className="task-cockpit-turn-card">
            <div className="task-cockpit-turn-header">
              <div>
                <div className="task-cockpit-turn-title">
                  Turn {displayTurnNumber} · {formatTurnClock(turn.startedTs)}
                </div>
                <div className="task-cockpit-turn-meta">
                  {turn.status === "in_progress"
                    ? "In progress"
                    : `Completed ${relativeTime(turn.endedTs ?? turn.startedTs)}`}
                  {files.length > 0
                    ? ` · ${files.length} file${files.length === 1 ? "" : "s"}`
                    : ""}
                </div>
              </div>
              <span className={`task-cockpit-turn-status ${turn.status}`}>
                {turn.status === "in_progress" ? "live" : "done"}
              </span>
            </div>
            {shouldShowPromptPreview(turn.promptPreview) ? (
              <div className="task-cockpit-turn-prompt">{turn.promptPreview}</div>
            ) : null}
            <div className="task-cockpit-turn-files">
              {files.length > 0 ? (
                files.map((file) => {
                  const isSelected =
                    selected?.turnId === turn.turnId && selected.path === file.path;
                  return (
                    <div
                      key={`${turn.turnId}:${file.path}`}
                      className={`task-cockpit-turn-file${isSelected ? " selected" : ""}`}
                    >
                      <button
                        className="task-cockpit-turn-file-main"
                        onClick={() => onSelect({ turnId: turn.turnId, path: file.path })}
                      >
                        <span className="task-cockpit-turn-file-path">
                          {file.path.split("/").pop() || file.path}
                        </span>
                        <span className="task-cockpit-turn-file-meta">
                          {file.edits.length > 0
                            ? `${file.edits.length} edit${file.edits.length === 1 ? "" : "s"}`
                            : "touched"}
                          {editHunkSummary(file.edits) ? ` · ${editHunkSummary(file.edits)}` : ""} ·{" "}
                          {relativeTime(file.lastEditTs)}
                        </span>
                      </button>
                      <div className="task-cockpit-turn-file-actions">
                        <button
                          className="secondary-button compact-button icon-button"
                          onClick={() => onRevealFile(file.path)}
                          title="Reveal file"
                        >
                          📁
                        </button>
                        {file.edits.length > 0 ? (
                          <button
                            className="secondary-button compact-button"
                            onClick={() => onOpenAgentDiffTab(file.path, file.edits)}
                            title="Open diff in a tab"
                          >
                            ↗
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="task-cockpit-turn-empty">No file edits captured for this turn.</div>
              )}
            </div>
          </article>
        );
      })}
    </div>
  );
}
