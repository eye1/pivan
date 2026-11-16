import type {
  CockpitDiffSelection,
  CockpitSessionFile,
  EditRecord,
} from "../../../shared/cockpitFacts";
import { relativeTime, workspaceRelativePath } from "../../../utils";
import { EmptyState } from "../../../sharedComponents";
import { fileNavRowProps, navigateFileRowsByArrow } from "./arrowFileNavigation";

function editHunkSummary(file: CockpitSessionFile): string | null {
  if (file.hunkCount === 0) return null;
  const firstExact = file.edits
    .flatMap((edit) => edit.hunks ?? [])
    .find((hunk) => hunk.beforeStartLine !== null);
  const lineLabel = firstExact
    ? ` · L${firstExact.beforeStartLine}${
        firstExact.beforeEndLine && firstExact.beforeEndLine !== firstExact.beforeStartLine
          ? `–${firstExact.beforeEndLine}`
          : ""
      }`
    : "";
  return `${file.hunkCount} hunk${file.hunkCount === 1 ? "" : "s"}${lineLabel}`;
}

function fileBadges(file: CockpitSessionFile): string[] {
  const badges: string[] = [];
  if (file.hasWrite) badges.push("write");
  if (file.hasNewFile) badges.push("new file");
  if (file.hasDelete) badges.push("delete");
  const hunkSummary = editHunkSummary(file);
  if (hunkSummary) badges.push(hunkSummary);
  return badges;
}

export function CockpitSessionFileList({
  files,
  selected,
  onSelect,
  onRevealFile,
  onOpenAgentDiffTab,
  workspaceRoot = null,
}: {
  files: CockpitSessionFile[];
  selected: CockpitDiffSelection | null;
  onSelect: (selection: CockpitDiffSelection) => void;
  onRevealFile: (path: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
  workspaceRoot?: string | null;
}) {
  if (files.length === 0) {
    return (
      <EmptyState
        title="No session diffs yet"
        body="Run the agent in this AI session until file diffs are captured for inspection."
      />
    );
  }

  const totalEdits = files.reduce((total, file) => total + file.editCount, 0);

  return (
    <div className="task-cockpit-timeline-list" aria-label="Session diff files">
      <article className="task-cockpit-turn-card session-files-card">
        <div className="task-cockpit-turn-header session-files-header">
          <div>
            <div className="task-cockpit-turn-title">Session files</div>
            <div className="task-cockpit-turn-meta">
              {files.length} file{files.length === 1 ? "" : "s"} · {totalEdits} edit
              {totalEdits === 1 ? "" : "s"}
            </div>
          </div>
        </div>
        <div className="task-cockpit-turn-files" onKeyDown={navigateFileRowsByArrow}>
          {files.map((file) => {
            const isSelected = selected?.path === file.path;
            const displayPath = workspaceRelativePath(file.path, workspaceRoot);
            const badges = fileBadges(file);
            return (
              <div
                key={file.path}
                className={`task-cockpit-turn-file session-file${isSelected ? " selected" : ""}`}
              >
                <button
                  className="task-cockpit-turn-file-main"
                  {...fileNavRowProps}
                  onClick={() => onSelect({ path: file.path })}
                  title={displayPath}
                >
                  <span className="task-cockpit-turn-file-path">
                    {displayPath.split("/").pop() || displayPath}
                  </span>
                  <span className="task-cockpit-turn-file-meta">
                    {file.editCount} edit{file.editCount === 1 ? "" : "s"}
                    {badges.length > 0 ? ` · ${badges.join(" · ")}` : ""} · latest{" "}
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
                  <button
                    className="secondary-button compact-button"
                    onClick={() => onOpenAgentDiffTab(file.path, file.edits)}
                    title="Open diff in a tab"
                  >
                    ↗
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </article>
    </div>
  );
}
