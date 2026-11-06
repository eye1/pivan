import { useMemo, useState } from "react";
import type { GitChangedFile, GitComparisonEntry, GitComparisonContext } from "../../../shared/git";
import { comparisonSelectionKey } from "../../../shared/git";
import { splitFilePath } from "../../../parsers/path-helpers";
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
function rowStatus(entry: GitComparisonEntry) {
  const localLabels = { staged: "Staged", unstaged: "Unstaged", untracked: "New" };
  return entry.scope === "branch" ? entry.status : `${entry.status} · ${localLabels[entry.scope]}`;
}
function paths(entries: GitComparisonEntry[]) {
  return [...new Set(entries.map((entry) => entry.path))];
}

function comparisonLabels(context: GitComparisonContext | undefined, missingRoots: number) {
  const observations = context?.observations ?? [];
  const count = (local: boolean) =>
    observations.reduce(
      (total, observation) =>
        total + paths(local ? observation.localEntries : observation.branchEntries).length,
      0,
    );
  const incomplete = Boolean(context?.error) || missingRoots > 0;
  const unavailable = observations.some((o) => o.branchError);
  return {
    branch: !observations.length
      ? "Branch changes"
      : unavailable && observations.every((o) => !o.target)
        ? "Branch changes (Unavailable)"
        : `Branch changes (${count(false)}${unavailable || incomplete || observations.some((o) => o.branchLimited) ? "+ / incomplete" : ""})`,
    local: !observations.length
      ? "Uncommitted changes"
      : `Uncommitted changes (${count(true)}${incomplete || observations.some((o) => o.localLimited) ? "+" : ""})`,
    limited: observations.some((o) =>
      context?.mode === "branch" ? o.branchLimited : o.localLimited,
    ),
  };
}

function comparisonReadStatus(context: GitComparisonContext | undefined, view: TaskGitStateView) {
  const loading = !context || context.revision === 0 || Boolean(context.requestId);
  const message = context?.observations.length
    ? null
    : view.status === "loading"
      ? "Loading task git state"
      : view.status === "no-task-repos"
        ? "No task repository metadata"
        : view.status === "no-match"
          ? "No matching task git root"
          : null;
  const selectedObservation = context?.observations.find((o) => o.root === context.selected?.root);
  const stale = Boolean(
    context?.selected &&
    (context.rootErrors[context.selected.root] ||
      (context.mode === "branch" && selectedObservation?.branchError)),
  );
  const reviewStatus = context?.contentError
    ? `${context.contentObservation ? "Last successful comparison" : "Comparison unavailable"} · ${context.contentError}`
    : stale
      ? `${context?.contentObservation ? "Last successful comparison" : "Comparison unavailable"} · Refresh Git to retry`
      : loading || context?.contentRequestId
        ? "Refreshing comparison…"
        : "";
  return { loading, message, reviewStatus };
}

export function TaskCockpitGitStateTab({
  view,
  taskPath,
  roots,
  onRevealFile,
  active = true,
}: {
  view: TaskGitStateView;
  taskPath: string;
  roots: { root: string; base: string }[];
  onRevealFile: (file: GitChangedFile) => void;
  active?: boolean;
}) {
  const { context, refresh, changeMode, select } = useTaskComparisons(taskPath, roots, active);
  const [visibleCount, setVisibleCount] = useState(100);
  const [collapsedRoots, setCollapsedRoots] = useState<Set<string>>(new Set());
  const mode = context?.mode ?? "branch";
  const observations = context?.observations ?? [];
  const missingRoots =
    "repoLabels" in view ? Math.max(0, view.repoLabels.length - roots.length) : 0;
  const labels = comparisonLabels(context, missingRoots);
  const selected = context?.selected;
  const selectedObservation = observations.find((o) => o.root === selected?.root);
  const selectedEntry =
    selectedObservation &&
    (mode === "branch" ? selectedObservation.branchEntries : selectedObservation.localEntries).find(
      (entry) =>
        selected &&
        comparisonSelectionKey({ root: selected.root, entry }) === comparisonSelectionKey(selected),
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
  const { loading, message, reviewStatus } = comparisonReadStatus(context, view);
  const accepted = context?.contentObservation;

  return (
    <div className="task-cockpit-split-tab task-cockpit-git-state-tab" aria-label="Task Git State">
      <section className="task-cockpit-column task-cockpit-git-list-column">
        <div className="task-cockpit-comparison-controls" role="group" aria-label="Git comparison">
          <button
            type="button"
            aria-pressed={mode === "branch"}
            onClick={() => changeMode("branch")}
          >
            {labels.branch}
          </button>
          <button type="button" aria-pressed={mode === "local"} onClick={() => changeMode("local")}>
            {labels.local}
          </button>
          <button type="button" onClick={refresh} disabled={loading}>
            Refresh Git
          </button>
          <span className="task-cockpit-git-readonly-chip">Read-only</span>
        </div>
        <div className="task-cockpit-comparison-status" aria-live="polite">
          <span>
            {loading
              ? "Reading comparison…"
              : context?.error
                ? `Last-known / incomplete: ${context.error}`
                : (message ??
                  (mode === "branch"
                    ? observations.some((o) => o.branchError)
                      ? "Comparison incomplete"
                      : "Committed files"
                    : "Staged and unstaged are separate comparisons. Unsaved editor buffers are not disk content."))}
          </span>
          {missingRoots > 0 ? (
            <span>
              {missingRoots} recorded {missingRoots === 1 ? "repository has" : "repositories have"}{" "}
              no unique matching checkout. Counts are incomplete.
            </span>
          ) : null}
        </div>
        <div className="task-cockpit-git-repos">
          {observations.map((observation) => {
            const entries =
              mode === "branch" ? observation.branchEntries : observation.localEntries;
            const names = paths(entries);
            const target = observation.target;
            const expanded = !collapsedRoots.has(observation.root);
            const available = mode !== "branch" || Boolean(target);
            const lastKnown = Boolean(
              context?.rootErrors[observation.root] ||
              (mode === "branch" && observation.branchError && target),
            );
            const limited =
              mode === "branch" ? observation.branchLimited : observation.localLimited;
            return (
              <section
                className={`diff-repo-group task-cockpit-comparison-repo ${expanded ? "expanded" : "collapsed"}`}
                key={observation.root}
                aria-label={observation.root}
              >
                <div className="diff-repo-group-header">
                  <button
                    type="button"
                    className="diff-repo-toggle"
                    aria-expanded={expanded}
                    title={`${expanded ? "Collapse" : "Expand"} ${observation.root.split("/").pop()}`}
                    onClick={() =>
                      setCollapsedRoots((prev) => {
                        const next = new Set(prev);
                        if (next.has(observation.root)) next.delete(observation.root);
                        else next.add(observation.root);
                        return next;
                      })
                    }
                  >
                    <span className="diff-repo-toggle-main">
                      <span className="diff-repo-chevron" aria-hidden="true">
                        {expanded ? "▾" : "▸"}
                      </span>
                      <span className="diff-repo-title-block">
                        <span className="section-title no-margin">
                          {observation.root.split("/").pop()}
                        </span>
                        <span className="diff-repo-summary">
                          <span className="diff-repo-pill">
                            {!available
                              ? "Unavailable"
                              : `${lastKnown ? "Last-known · " : ""}${names.length}${limited ? "+" : ""} ${names.length === 1 ? "file" : "files"}`}
                          </span>
                          <span className="diff-repo-branch">
                            {observation.branch || "Detached HEAD"}
                          </span>
                        </span>
                      </span>
                    </span>
                  </button>
                </div>
                {expanded ? (
                  <div className="diff-repo-group-body">
                    <div className="task-cockpit-comparison-details">
                      {mode === "branch" ? (
                        target ? (
                          <details>
                            <summary>
                              {target.reference.replace("refs/remotes/", "")}…{observation.branch} ·{" "}
                              {target.source}
                              {target.confirmed ||
                              target.source === "Recorded base · unpublished branch"
                                ? ""
                                : " · Last-known / unconfirmed"}
                            </summary>
                            <p>
                              Target {target.sha.slice(0, 8)} · Remote currency unknown · Conflicts:
                              Unknown
                            </p>
                            <p>
                              {target.repository} · merge-base {target.mergeBase.slice(0, 8)} → HEAD{" "}
                              {observation.head.slice(0, 8)}
                            </p>
                            <p>
                              Local ref observed{" "}
                              {new Date(
                                observation.retainedBranchObservedAt ?? observation.observedAt,
                              ).toISOString()}
                              . Fetch time unknown. Refresh does not fetch.
                            </p>
                            {observation.branchError ? (
                              <p>Refresh failed: {observation.branchError}</p>
                            ) : null}
                          </details>
                        ) : (
                          <div>
                            <p role="status">Branch comparison unavailable</p>
                            <details>
                              <summary>Why unavailable?</summary>
                              <p>{observation.branchError}</p>
                            </details>
                          </div>
                        )
                      ) : null}
                      <div className="task-cockpit-root-freshness" role="status">
                        {lastKnown ? "Last-known comparison" : ""}
                      </div>
                    </div>
                    {names.length === 0 && available ? (
                      <div>
                        <p>
                          {lastKnown ? "Last-known · " : ""}
                          {mode === "branch"
                            ? "No committed changes yet"
                            : "No uncommitted changes"}
                        </p>
                        {mode === "branch" && observation.localEntries.length > 0 ? (
                          <button
                            type="button"
                            className="task-cockpit-comparison-local-action"
                            onClick={() => changeMode("local")}
                          >
                            View Uncommitted changes
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                    {available && names.length > 0 ? (
                      <div className="diff-file-groups compact">
                        {[false, true].map((added) => {
                          const visible = entries.filter(
                            (entry) =>
                              (entry.scope === "untracked" || entry.status === "A") === added &&
                              names.slice(0, visibleCount).includes(entry.path),
                          );
                          return (
                            <section key={String(added)}>
                              <div className="section-title diff-subsection-title">
                                {added ? "New files" : "Changed"}
                              </div>
                              {visible.length ? (
                                <ul className="tree-list">
                                  {visible.map((entry) => {
                                    const file = {
                                      path: `${observation.root}/${entry.path}`,
                                      repoRelativePath: entry.path,
                                      status: "",
                                    };
                                    const identity = comparisonSelectionKey({
                                      root: observation.root,
                                      entry,
                                    });
                                    const isSelected = Boolean(
                                      selected && identity === comparisonSelectionKey(selected),
                                    );
                                    const { dir, filename } = splitFilePath(entry.path);
                                    return (
                                      <li
                                        className="diff-file-list-item task-cockpit-comparison-row"
                                        key={identity}
                                      >
                                        <button
                                          type="button"
                                          className={`tree-button task-button diff-file-row${isSelected ? " active" : ""}`}
                                          aria-label={`${entry.path} · ${scopeLabels[entry.scope]}`}
                                          aria-pressed={isSelected}
                                          onClick={() => select({ root: observation.root, entry })}
                                        >
                                          <span className="task-button-main">
                                            <span className="tree-node-label diff-file-label">
                                              <span className="diff-file-filename">{filename}</span>
                                              {dir ? (
                                                <span className="diff-file-dir">{dir}</span>
                                              ) : null}
                                            </span>
                                            <span className="tree-meta">{rowStatus(entry)}</span>
                                          </span>
                                        </button>
                                        <button
                                          type="button"
                                          className="task-cockpit-comparison-reveal"
                                          title="Reveal in file tree"
                                          aria-label={`Reveal ${entry.path} in Files`}
                                          onClick={() => onRevealFile(file)}
                                        >
                                          <svg
                                            viewBox="0 0 14 14"
                                            width="11"
                                            height="11"
                                            aria-hidden="true"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="1.4"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                          >
                                            <path d="M2 3.5v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H7L6 4.5H3a1 1 0 0 0-1 1z" />
                                            <path d="M9.5 7 7 9.5 4.5 7" fill="none" />
                                            <path d="M7 4.5v5" />
                                          </svg>
                                        </button>
                                      </li>
                                    );
                                  })}
                                </ul>
                              ) : (
                                <div className="muted-note">
                                  {added ? "No new files." : "No changed files."}
                                </div>
                              )}
                            </section>
                          );
                        })}
                      </div>
                    ) : null}
                    {names.length > visibleCount ? (
                      <button type="button" onClick={() => setVisibleCount((n) => n + 100)}>
                        Show more files
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </section>
            );
          })}
          {labels.limited ? (
            <p role="note">Limited to 500 comparisons per repository; counts are incomplete.</p>
          ) : null}
        </div>
      </section>
      <section className="task-cockpit-column task-cockpit-git-diff-column">
        {message ||
        (!selected &&
          (!observations.length || observations.every((o) => mode === "branch" && !o.target))) ? (
          <EmptyState
            title={message ?? (loading ? "Comparison pending" : "Comparison unavailable")}
            body={
              message
                ? "The cockpit will not guess from global dirty repositories."
                : loading
                  ? "Waiting for the first Git observation."
                  : "Uncommitted changes can be inspected separately."
            }
          />
        ) : (
          <TaskCockpitGitDiffPreviewPane
            selectedFile={selectedFile}
            originalContent={context?.content?.original ?? null}
            modifiedContent={context?.content?.modified ?? null}
            diffNotice={context?.content?.notice ?? null}
            isLoadingDiff={Boolean(context?.contentRequestId)}
            comparisonIdentity={selected ? comparisonSelectionKey(selected) : undefined}
            reviewStatus={reviewStatus}
            unavailableReason={context?.contentError ?? undefined}
            provenance={
              accepted
                ? `Read at HEAD ${accepted.head.slice(0, 8)}${accepted.target && selectedEntry?.scope === "branch" ? ` · merge-base ${accepted.target.mergeBase.slice(0, 8)}` : ""} · ${new Date(accepted.observedAt).toISOString()}`
                : undefined
            }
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
