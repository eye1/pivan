import { useMemo, useState } from "react";
import type { GitChangedFile, GitComparisonEntry } from "../../../shared/git";
import type { TaskGitStateView } from "../../git/domain/taskGitState";
import { useTaskComparisons } from "../../git/hooks/useTaskGitInventory";
import { EmptyState } from "../../../sharedComponents";
import { TaskCockpitGitDiffPreviewPane } from "./TaskCockpitGitDiffPreviewPane";

const scopeLabels = {
  branch: "Merge-base → HEAD",
  staged: "HEAD → Index",
  unstaged: "Index → Disk",
  untracked: "New on disk",
};
function paths(entries: GitComparisonEntry[]) {
  return [...new Set(entries.map((entry) => entry.path))];
}

export function TaskCockpitGitStateTab({
  view,
  taskPath,
  roots,
  onRevealFile,
}: {
  view: TaskGitStateView;
  taskPath: string;
  roots: { root: string; base: string }[];
  onRevealFile: (file: GitChangedFile) => void;
}) {
  const { context, refresh, changeMode, select } = useTaskComparisons(taskPath, roots);
  const [visibleCount, setVisibleCount] = useState(100);
  const mode = context?.mode ?? "branch";
  const observations = context?.observations ?? [];
  const count = (local: boolean) =>
    observations.reduce(
      (total, observation) =>
        total + paths(local ? observation.localEntries : observation.branchEntries).length,
      0,
    );
  const limited = observations.some((o) => (mode === "branch" ? o.branchLimited : o.localLimited));
  const branchUnavailable = observations.some((o) => o.branchError);
  const missingRoots =
    "repoLabels" in view ? Math.max(0, view.repoLabels.length - roots.length) : 0;
  const incomplete = Boolean(context?.error) || missingRoots > 0;
  const selected = context?.selected;
  const selectedObservation = observations.find((o) => o.root === selected?.root);
  const selectedEntry =
    selectedObservation &&
    (mode === "branch" ? selectedObservation.branchEntries : selectedObservation.localEntries).find(
      (entry) => JSON.stringify(entry) === JSON.stringify(selected?.entry),
    );
  const selectedFile = useMemo(
    () =>
      selected && selectedEntry
        ? {
            path: `${selected.root}/${selectedEntry.path}`,
            repoRelativePath: selectedEntry.path,
            status: `${selectedEntry.status} · ${scopeLabels[selectedEntry.scope]}`,
          }
        : null,
    [selected, selectedEntry],
  );
  const loading = !context || Boolean(context.requestId);
  const message =
    view.status === "loading"
      ? "Loading task git state"
      : view.status === "no-task-repos"
        ? "No task repository metadata"
        : view.status === "no-match"
          ? "No matching task git root"
          : null;

  return (
    <div className="task-cockpit-split-tab task-cockpit-git-state-tab" aria-label="Task Git State">
      <section className="task-cockpit-column task-cockpit-git-list-column">
        <div className="task-cockpit-comparison-controls" role="group" aria-label="Git comparison">
          <button
            type="button"
            aria-pressed={mode === "branch"}
            onClick={() => changeMode("branch")}
          >
            Branch changes
            {observations.length
              ? branchUnavailable && observations.every((o) => !o.target)
                ? " (Unavailable)"
                : ` (${count(false)}${branchUnavailable || incomplete || observations.some((o) => o.branchLimited) ? "+ / incomplete" : ""})`
              : ""}
          </button>
          <button type="button" aria-pressed={mode === "local"} onClick={() => changeMode("local")}>
            Uncommitted changes
            {observations.length
              ? ` (${count(true)}${incomplete || observations.some((o) => o.localLimited) ? "+" : ""})`
              : ""}
          </button>
          <button type="button" onClick={refresh} disabled={loading}>
            Refresh Git
          </button>
        </div>
        <div className="task-cockpit-comparison-status" aria-live="polite">
          <span>Read-only · {mode === "branch" ? "Committed files" : "Unique local files"}</span>
          {loading ? <p>Reading comparison…</p> : null}
          {context?.error ? <p role="alert">Comparison unavailable: {context.error}</p> : null}
          {message ? <p>{message}</p> : null}
          {!message && missingRoots > 0 ? (
            <p role="status">
              {missingRoots} recorded {missingRoots === 1 ? "repository has" : "repositories have"}{" "}
              no unique matching checkout. Counts are incomplete.
            </p>
          ) : null}
        </div>
        <div className="task-cockpit-git-repos">
          {!loading &&
            observations.map((observation) => {
              const entries =
                mode === "branch" ? observation.branchEntries : observation.localEntries;
              const names = paths(entries);
              const target = observation.target;
              return (
                <section
                  className="task-cockpit-comparison-repo"
                  key={observation.root}
                  aria-label={observation.root}
                >
                  <strong>
                    {observation.root.split("/").pop()} · {observation.branch || "Detached HEAD"}
                  </strong>
                  {mode === "branch" ? (
                    target ? (
                      <>
                        <p>
                          {target.reference.replace("refs/remotes/", "")}…{observation.branch} ·{" "}
                          {target.source}
                          {target.confirmed ? "" : " · Last-known / unconfirmed"}
                        </p>
                        <p>
                          Target {target.sha.slice(0, 8)} · Remote currency unknown · Conflicts:
                          Unknown
                        </p>
                        <details>
                          <summary>Comparison details</summary>
                          <p>
                            {target.repository} · merge-base {target.mergeBase.slice(0, 8)} → HEAD{" "}
                            {observation.head.slice(0, 8)}
                          </p>
                          <p>
                            Local ref observed {new Date(observation.observedAt).toISOString()}.
                            Fetch time unknown. Refresh does not fetch.
                          </p>
                        </details>
                      </>
                    ) : (
                      <p role="status">Branch comparison unavailable: {observation.branchError}</p>
                    )
                  ) : (
                    <p>
                      Staged and unstaged are separate comparisons. Unsaved editor buffers are not
                      disk content.
                    </p>
                  )}
                  {names.length === 0 && (mode !== "branch" || target) ? (
                    <p>
                      {mode === "branch"
                        ? "No committed branch changes"
                        : "Task working tree clean"}
                    </p>
                  ) : null}
                  {names.slice(0, visibleCount).map((path) => (
                    <div className="task-cockpit-comparison-file" key={path}>
                      <span title={path}>{path}</span>
                      <div>
                        {entries
                          .filter((entry) => entry.path === path)
                          .map((entry) => (
                            <button
                              type="button"
                              key={JSON.stringify(entry)}
                              aria-label={`${path} · ${scopeLabels[entry.scope]}`}
                              aria-pressed={
                                selectedFile?.path === `${observation.root}/${path}` &&
                                selectedEntry?.scope === entry.scope
                              }
                              onClick={() => select({ root: observation.root, entry })}
                            >
                              {entry.status} · {scopeLabels[entry.scope]}
                            </button>
                          ))}
                        <button
                          type="button"
                          aria-label={`Reveal ${path} in Files`}
                          onClick={() =>
                            onRevealFile({
                              path: `${observation.root}/${path}`,
                              repoRelativePath: path,
                              status: "",
                            })
                          }
                        >
                          Reveal
                        </button>
                      </div>
                    </div>
                  ))}
                  {names.length > visibleCount ? (
                    <button type="button" onClick={() => setVisibleCount((n) => n + 100)}>
                      Show more files
                    </button>
                  ) : null}
                </section>
              );
            })}
          {limited ? (
            <p role="note">Limited to 500 comparisons per repository; counts are incomplete.</p>
          ) : null}
        </div>
      </section>
      <section className="task-cockpit-column task-cockpit-git-diff-column">
        {message ? (
          <EmptyState
            title={message}
            body="The cockpit will not guess from global dirty repositories."
          />
        ) : (
          <TaskCockpitGitDiffPreviewPane
            selectedFile={loading ? null : selectedFile}
            originalContent={context?.content?.original ?? null}
            modifiedContent={context?.content?.modified ?? null}
            diffNotice={context?.content?.notice ?? null}
            isLoadingDiff={Boolean(context?.contentRequestId)}
            comparisonLabel={
              selectedEntry
                ? scopeLabels[selectedEntry.scope]
                : mode === "branch"
                  ? "Merge-base → HEAD"
                  : "Index / disk"
            }
          />
        )}
      </section>
    </div>
  );
}
