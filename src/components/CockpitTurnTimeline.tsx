import type { CockpitDiffSelection, CockpitTurn, CockpitTurnFile, EditRecord } from "../types";
import { relativeTime, workspaceRelativePath } from "../utils";
import { EmptyState } from "../sharedComponents";

// Harness-path filtering

export function isHarnessReviewPath(path: string): boolean {
  return (
    /\/epics\//.test(path) ||
    /\/audits\//.test(path) ||
    /\/reports\//.test(path) ||
    /\/(CLAUDE|README|SETUP|MEMORY|repos)\.md$/.test(path) ||
    /\/(INDEX|epic|checklist|plan|trace)\.md$/.test(path)
  );
}

// Turn file helpers

export function getTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files)
    .filter((file) => !isHarnessReviewPath(file.path))
    .sort((left, right) => right.lastEditTs - left.lastEditTs);
}

export function getVisibleTurns(turns: CockpitTurn[]): CockpitTurn[] {
  return turns.filter((turn) => getTurnFiles(turn).some((file) => file.edits.length > 0));
}

// CockpitTurnTimeline

function formatTurnClock(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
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
  workspaceRoot,
  onSelect,
  onRevealFile,
  onOpenAgentDiffTab,
}: {
  turns: CockpitTurn[];
  selected: CockpitDiffSelection | null;
  workspaceRoot: string | null;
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
                          {workspaceRelativePath(file.path, workspaceRoot)}
                        </span>
                        <span className="task-cockpit-turn-file-meta">
                          {file.edits.length > 0
                            ? `${file.edits.length} edit${file.edits.length === 1 ? "" : "s"}`
                            : "touched"}{" "}
                          · {relativeTime(file.lastEditTs)}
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
