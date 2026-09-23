import type { GitPreview } from "../../../types/gitPreview";
import { useMemo, useState } from "react";
import { DiffRepoGroup } from "../../git/ui/DiffRepoGroup";
import type { GitChangedFile } from "../../../shared/git";
import type { TaskGitStateView } from "../../git/domain/taskGitState";
import { EmptyState } from "../../../sharedComponents";
import { TaskCockpitGitDiffPreviewPane } from "./TaskCockpitGitDiffPreviewPane";

function emptyStateFor(view: TaskGitStateView) {
  switch (view.status) {
    case "loading":
      return {
        title: "Loading task git state",
        body: "Pivan is reading existing multi-repo git status before matching task repositories.",
      };
    case "no-task-repos":
      return {
        title: "No task repository metadata",
        body: "This task has no recorded repository metadata, so the cockpit will not guess from global dirty repos.",
      };
    case "no-match":
      return {
        title: "No matching task git root",
        body: `Recorded repositories: ${view.repoLabels.join(", ")}. Refresh Git or recreate the task worktree if the branch was cleaned up.`,
      };
    case "clean":
      return {
        title: "Task working tree clean",
        body: `Matched ${view.repos.length} task git ${view.repos.length === 1 ? "root" : "roots"}; no changed files are currently reported.`,
      };
    default:
      return null;
  }
}

export function TaskCockpitGitStateTab({
  view,
  selectedDiffPath,
  diffOriginalContent,
  diffPreview,
  diffModifiedContent,
  diffNotice,
  isLoadingDiff,
  onOpenDiff,
  onRevealFile,
}: {
  view: TaskGitStateView;
  selectedDiffPath: string | null;
  diffOriginalContent: string | null;
  diffPreview?: GitPreview | null;
  diffModifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  onOpenDiff: (file: GitChangedFile) => void;
  onRevealFile: (file: GitChangedFile) => void;
}) {
  const [collapsedRoots, setCollapsedRoots] = useState<Set<string>>(new Set());
  const emptyState = emptyStateFor(view);
  const selectedFile = useMemo(
    () =>
      selectedDiffPath
        ? (view.repos
            .flatMap((repo) => repo.files)
            .find((file) => file.path === selectedDiffPath) ?? null)
        : null,
    [selectedDiffPath, view.repos],
  );

  if (emptyState) {
    return <EmptyState title={emptyState.title} body={emptyState.body} />;
  }

  return (
    <div className="task-cockpit-split-tab task-cockpit-git-state-tab" aria-label="Task Git State">
      <section className="task-cockpit-column task-cockpit-git-list-column">
        <div className="task-cockpit-git-state-summary">
          <div>
            <div className="cockpit-section-label">Task git state</div>
            <p>
              {view.changedFileCount} git changed {view.changedFileCount === 1 ? "file" : "files"}
              {" across "}
              {view.repos.length} matched task {view.repos.length === 1 ? "root" : "roots"}.
            </p>
          </div>
          <span className="task-cockpit-git-readonly-chip">Read-only</span>
        </div>

        <div className="task-cockpit-git-repos">
          {view.repos.map((repo) => (
            <DiffRepoGroup
              key={repo.repoRoot}
              label={repo.displayName}
              repoStatus={repo}
              selectedDiffPath={selectedDiffPath}
              isExpanded={!collapsedRoots.has(repo.repoRoot)}
              showCommitAction={false}
              onToggleExpanded={() => {
                setCollapsedRoots((prev) => {
                  const next = new Set(prev);
                  if (next.has(repo.repoRoot)) next.delete(repo.repoRoot);
                  else next.add(repo.repoRoot);
                  return next;
                });
              }}
              onOpenDiff={onOpenDiff}
              onRevealFile={onRevealFile}
              onCommitAndPush={async () => "Task Cockpit Git State is read-only."}
            />
          ))}
        </div>
      </section>
      <section className="task-cockpit-column task-cockpit-git-diff-column">
        <TaskCockpitGitDiffPreviewPane
          selectedFile={selectedFile}
          originalContent={diffOriginalContent}
          preview={diffPreview}
          modifiedContent={diffModifiedContent}
          diffNotice={diffNotice}
          isLoadingDiff={isLoadingDiff}
        />
      </section>
    </div>
  );
}
