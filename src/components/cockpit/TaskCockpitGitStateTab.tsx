import { useMemo, useState } from "react";
import { DiffRepoGroup } from "../DiffRepoGroup";
import type { GitChangedFile } from "../../types";
import type { TaskGitStateView } from "../../lib/taskGitState";
import { EmptyState } from "../../sharedComponents";
import { TaskCockpitGitDiffPreviewPane } from "./TaskCockpitGitDiffPreviewPane";

function formatAheadBehind(aheadBy: number | null, behindBy: number | null) {
  const parts: string[] = [];
  if (aheadBy && aheadBy > 0) parts.push(`ahead ${aheadBy}`);
  if (behindBy && behindBy > 0) parts.push(`behind ${behindBy}`);
  return parts.length ? parts.join(" · ") : "up to date";
}

function repoMetadataLine(repo: TaskGitStateView["repos"][number]) {
  const parts = [repo.rootKindLabel];
  if (repo.branch) parts.push(`branch ${repo.branch}`);
  if (repo.upstream) parts.push(`tracks ${repo.upstream}`);
  parts.push(formatAheadBehind(repo.aheadBy, repo.behindBy));
  return parts.join(" · ");
}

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
  diffModifiedContent,
  diffNotice,
  isLoadingDiff,
  onOpenDiff,
  onRevealFile,
}: {
  view: TaskGitStateView;
  selectedDiffPath: string | null;
  diffOriginalContent: string | null;
  diffModifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  onOpenDiff: (file: GitChangedFile) => void;
  onRevealFile: (file: GitChangedFile) => void;
}) {
  const [collapsedRoots, setCollapsedRoots] = useState<Set<string>>(new Set());
  const emptyState = emptyStateFor(view);
  const matchedRootSummary = useMemo(
    () =>
      view.repos.map((repo) => ({
        root: repo.repoRoot,
        label: repo.displayName,
        metadata: repoMetadataLine(repo),
      })),
    [view.repos],
  );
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

        <div className="task-cockpit-git-root-summary" aria-label="Matched git roots">
          {matchedRootSummary.map((repo) => (
            <div key={repo.root} className="task-cockpit-git-root-row">
              <strong>{repo.label}</strong>
              <span>{repo.metadata}</span>
            </div>
          ))}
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
          modifiedContent={diffModifiedContent}
          diffNotice={diffNotice}
          isLoadingDiff={isLoadingDiff}
        />
      </section>
    </div>
  );
}
