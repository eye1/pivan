import {
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from "react";
import type {
  GitChangedFile,
  GitComparison,
  GitComparisonEntry,
  GitComparisonContext,
  GitComparisonSelection,
} from "../../../shared/git";
import { comparisonSelectionKey } from "../../../shared/git";
import { splitFilePath } from "../../../parsers/path-helpers";
import { comparisonCategoryPaths, type TaskGitStateView } from "../../git/domain/taskGitState";
import { sortChangedEntries } from "../../git/domain/changedFileOrder";
import { useTaskComparisons } from "../../git/hooks/useTaskGitInventory";
import { useLiveChangeSize, type LiveChangeSize } from "../../git/hooks/useLiveChangeSize";
import { formatCount, formatDelta } from "../../../shared/changeSize";
import { ChangeSizeTable } from "../../../shared/ui/ChangeSizeTable";
import { EmptyState } from "../../../sharedComponents";
import { fileNavRowProps, navigateFileRowsByArrow } from "./arrowFileNavigation";
import { TaskCockpitGitDiffPreviewPane } from "./TaskCockpitGitDiffPreviewPane";

const scopeLabels = {
  branch: "Merge-base → HEAD",
  staged: "HEAD → Index",
  unstaged: "Index → Disk",
  untracked: "New on disk",
};
function rowStatus(entry: GitComparisonEntry) {
  const localLabels = { staged: "Staged", unstaged: "Unstaged", untracked: "New" };
  return entry.scope === "branch"
    ? `${entry.status} · Committed`
    : `${entry.status} · ${localLabels[entry.scope]}`;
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
      (context.selected.entry.scope === "branch" && selectedObservation?.branchError)),
  );
  const reviewStatus = context?.contentError
    ? `${context.contentObservation ? "Last successful comparison" : "Comparison unavailable"} · ${context.contentError}`
    : stale
      ? `${context?.contentObservation ? "Last successful comparison" : "Comparison unavailable"} · Refresh Git to retry`
      : "";
  const statusMessage = context?.error
    ? `Last-known / incomplete: ${context.error}`
    : (message ??
      (context?.observations.some((o) => o.branchError) ? "Comparison incomplete" : ""));
  return { loading, message, statusMessage, reviewStatus };
}

function LiveChangeSizePanel({
  live,
  repoName,
}: {
  live: LiveChangeSize | null;
  repoName: string;
}) {
  if (!live) return null;
  const size = live.size;
  const total = size?.totals.headline;
  return (
    <details
      className="change-size-details task-cockpit-change-size"
      aria-busy={live.status === "loading"}
    >
      <summary>
        Change size
        {total
          ? ` · ${formatCount(total.files)} ${total.files === 1 ? "file" : "files"} · ${formatDelta(total.linesAdded, total.linesRemoved)} lines · ${formatDelta(total.charsAdded, total.charsRemoved)} chars`
          : live.status === "loading"
            ? " · measuring…"
            : ""}
        <span className="change-size-unsaved" title="Measured now from this worktree; not recorded">
          {" "}
          · not saved
        </span>
        {live.status === "error" ? " · last result" : ""}
      </summary>
      {live.status === "error" ? (
        <p className="change-size-note kanban-error-text" role="status">
          Could not measure: {live.message}
        </p>
      ) : null}
      {size ? (
        size.totals.all.files === 0 ? (
          <p className="change-size-note">No changes against the base.</p>
        ) : (
          <ChangeSizeTable size={size} caption={`Live change size for ${repoName}`} />
        )
      ) : live.status === "loading" ? (
        <p className="change-size-note">Measuring…</p>
      ) : null}
    </details>
  );
}

function RepoChangeSize({
  observation,
  repoName,
  revision,
  active,
}: {
  observation: GitComparison;
  repoName: string;
  revision: number;
  active: boolean;
}) {
  const live = useLiveChangeSize(
    observation.root,
    observation.target?.mergeBase ?? null,
    revision,
    active,
  );
  return <LiveChangeSizePanel live={live} repoName={repoName} />;
}

function groupRows(observation: GitComparison, group: "local" | "branch", visibleCount: number) {
  const entries = sortChangedEntries(
    group === "branch" ? observation.branchEntries : observation.localEntries,
  );
  const names = comparisonCategoryPaths(entries);
  const shown = new Set(names.slice(0, visibleCount));
  return {
    names,
    available: group === "local" || Boolean(observation.target),
    rows: entries.filter((entry) => shown.has(entry.path)),
  };
}

function firstDisplayedSelection(
  observations: GitComparison[],
  collapsedRoots: string[],
  visibleCount: number,
): GitComparisonSelection | null {
  for (const observation of observations) {
    if (collapsedRoots.includes(observation.root)) continue;
    for (const group of ["local", "branch"] as const) {
      const { available, rows } = groupRows(observation, group, visibleCount);
      if (available && rows.length) return { root: observation.root, entry: rows[0] };
    }
  }
  return null;
}

function useInitialFileDefault(
  active: boolean,
  context: GitComparisonContext | undefined,
  selectDefault: (selected: GitComparisonSelection) => void,
) {
  const first =
    active && context && !context.selected
      ? firstDisplayedSelection(
          context.observations,
          context.review.collapsedRoots,
          context.review.visibleCount,
        )
      : null;
  const firstKey = first ? comparisonSelectionKey(first) : null;
  const readFirstSelection = useEffectEvent(() => first);
  useEffect(() => {
    if (firstKey === null) return;
    const selection = readFirstSelection();
    if (selection) selectDefault(selection);
  }, [firstKey, selectDefault]);
}

function missingRootsLabel(view: TaskGitStateView, rootCount: number) {
  if (!("repoLabels" in view)) return null;
  const missing = Math.max(0, view.repoLabels.length - rootCount);
  if (!missing) return null;
  const [one, many] =
    new Set(view.repoLabels).size < view.repoLabels.length
      ? ["allocation", "allocations"]
      : ["repository", "repositories"];
  return `${missing} recorded ${missing === 1 ? `${one} has` : `${many} have`} no unique matching checkout. Counts are incomplete.`;
}

function isMeasurable(element: HTMLElement | null | undefined) {
  const box = element?.getClientRects()[0];
  return Boolean(box && box.width > 0 && box.height > 0);
}
function readViewport(list: HTMLElement | null, preview: HTMLElement | null) {
  if (!isMeasurable(list)) return null;
  const viewer = preview?.querySelector<HTMLElement>(".read-only-diff-viewer");
  if (viewer && !isMeasurable(viewer)) return null;
  return {
    listTop: list!.scrollTop,
    viewerTop: viewer?.scrollTop ?? 0,
    viewerLeft: viewer?.scrollLeft ?? 0,
  };
}

export type GitOpeningFocus = {
  active: boolean;
  pending: boolean;
  contextId?: string;
  hadRoots?: boolean;
};

function completeOpeningFocus(opening: GitOpeningFocus) {
  opening.pending = false;
}

type GitTabProps = {
  openingFocusRef?: RefObject<GitOpeningFocus>;
  view: TaskGitStateView;
  taskPath: string;
  roots: { root: string; base: string }[];
  onRevealFile: (file: GitChangedFile) => void;
  active?: boolean;
};

type Comparison = ReturnType<typeof useTaskComparisons>;

export function TaskCockpitGitStateTab(props: GitTabProps & { comparison?: Comparison }) {
  return props.comparison ? (
    <TaskCockpitGitStatePanel {...props} comparison={props.comparison} />
  ) : (
    <StandaloneGitStateTab {...props} />
  );
}

function StandaloneGitStateTab(props: GitTabProps) {
  const comparison = useTaskComparisons(props.taskPath, props.roots, props.active ?? true);
  return <TaskCockpitGitStatePanel {...props} comparison={comparison} />;
}

function TaskCockpitGitStatePanel({
  view,
  roots,
  onRevealFile,
  active = true,
  comparison,
  openingFocusRef,
}: GitTabProps & { comparison: Comparison }) {
  const { contextId, context, refresh, changeReview, saveViewport, select } = comparison;
  const listRef = useRef<HTMLDivElement>(null);
  const previewRef = useRef<HTMLElement>(null);
  const restored = useRef<{ list?: string; viewer?: string }>({});
  const localOpeningFocus = useRef<GitOpeningFocus>({ active: false, pending: false });
  const openingFocus = openingFocusRef ?? localOpeningFocus;
  const lastVisible = useRef<{
    contextId: string;
    selectedKey: string | undefined;
    viewport: GitComparisonContext["review"]["viewport"];
  } | null>(null);
  const visibleCount = context?.review.visibleCount ?? 100;
  const collapsedRoots = context?.review.collapsedRoots ?? [];
  const observations = context?.observations ?? [];
  const missing = missingRootsLabel(view, roots.length);
  const selected = context?.selected;
  const selectedKey = selected ? comparisonSelectionKey(selected) : undefined;
  const selectedObservation = observations.find((o) => o.root === selected?.root);
  const selectedEntry =
    (selectedObservation &&
      selected &&
      (selected.entry.scope === "branch"
        ? selectedObservation.branchEntries
        : selectedObservation.localEntries
      ).find((entry) => comparisonSelectionKey({ root: selected.root, entry }) === selectedKey)) ??
    (context?.targetRequestId && selected?.entry.scope === "branch" ? selected.entry : undefined);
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
  useInitialFileDefault(active, context, comparison.selectDefault);
  const { loading, message, statusMessage, reviewStatus } = comparisonReadStatus(context, view);
  const busy = loading || Boolean(context?.targetRequestId) || Boolean(context?.contentRequestId);
  const accepted = context?.contentObservation;

  const captureViewport = useCallback(() => {
    if (!active) return;
    const viewport = readViewport(listRef.current, previewRef.current);
    if (viewport) lastVisible.current = { contextId, selectedKey, viewport };
  }, [active, contextId, selectedKey]);
  useLayoutEffect(() => {
    const list = listRef.current;
    const preview = previewRef.current;
    return () => {
      const fallback = lastVisible.current;
      const viewport =
        readViewport(list, preview) ??
        (fallback?.contextId === contextId ? fallback.viewport : null);
      if (viewport) saveViewport(viewport);
    };
  }, [contextId, saveViewport]);
  useLayoutEffect(() => {
    const fallback = lastVisible.current;
    if (fallback?.contextId !== contextId) lastVisible.current = null;
    else if (fallback.selectedKey !== selectedKey) {
      lastVisible.current = {
        contextId,
        selectedKey,
        viewport: { ...fallback.viewport, viewerTop: 0, viewerLeft: 0 },
      };
    }
    if (!active || !context) return;
    const viewerKey = JSON.stringify([contextId, selectedKey]);
    const viewport = context.review.viewport;
    const restore = () => {
      if (isMeasurable(listRef.current) && restored.current.list !== contextId) {
        listRef.current!.scrollTop = viewport.listTop;
        restored.current.list = contextId;
      }
      const viewer = previewRef.current?.querySelector<HTMLElement>(".read-only-diff-viewer");
      if (viewer && isMeasurable(viewer) && restored.current.viewer !== viewerKey) {
        viewer.scrollTop = viewport.viewerTop;
        viewer.scrollLeft = viewport.viewerLeft;
        restored.current.viewer = viewerKey;
      }
    };
    restore();
    captureViewport();
  }, [active, contextId, selectedKey, context, captureViewport]);

  useLayoutEffect(() => {
    const opening = openingFocus.current;
    if (!active) {
      opening.active = false;
      opening.pending = false;
      return;
    }
    if (!opening.active) {
      opening.active = true;
      opening.pending = true;
    } else if (opening.contextId !== contextId && opening.hadRoots) {
      opening.pending = false;
    }
    opening.contextId = contextId;
    opening.hadRoots = roots.length > 0;
    const cancel = () => {
      opening.pending = false;
    };
    document.addEventListener("focusin", cancel, true);
    document.addEventListener("pointerdown", cancel, true);
    document.addEventListener("keydown", cancel, true);
    return () => {
      document.removeEventListener("focusin", cancel, true);
      document.removeEventListener("pointerdown", cancel, true);
      document.removeEventListener("keydown", cancel, true);
    };
  }, [active, contextId, openingFocus, roots.length]);
  useLayoutEffect(() => {
    if (!active || !openingFocus.current.pending || !selectedKey) return;
    const row = listRef.current?.querySelector<HTMLButtonElement>(
      '[data-file-nav-row][aria-pressed="true"]',
    );
    if (!row) return;
    completeOpeningFocus(openingFocus.current);
    row.focus({ preventScroll: true });
  });

  return (
    <div
      className="task-cockpit-split-tab task-cockpit-git-state-tab"
      aria-label="Task Git State"
      onScrollCapture={captureViewport}
    >
      <section className="task-cockpit-column task-cockpit-git-list-column">
        <div className="task-cockpit-comparison-controls">
          <span className="section-title no-margin">Changes</span>
          <span
            className="task-cockpit-comparison-activity"
            role="img"
            aria-label="Git comparison activity"
            aria-busy={busy}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <circle cx="8" cy="8" r="5.5" />
            </svg>
          </span>
          <button
            type="button"
            className="secondary icon-button"
            onClick={refresh}
            disabled={loading}
            title="Refresh Git"
            aria-label="Refresh Git"
          >
            <svg
              viewBox="0 0 16 16"
              width="14"
              height="14"
              aria-hidden="true"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M13.5 6A5.5 5.5 0 1 0 13 11M13.5 2.5V6H10" />
            </svg>
          </button>
        </div>
        {statusMessage || missing ? (
          <div className="task-cockpit-comparison-status" aria-live="polite">
            {statusMessage ? <span>{statusMessage}</span> : null}
            {missing ? <span>{missing}</span> : null}
          </div>
        ) : null}
        <div className="task-cockpit-git-repos" ref={listRef} onKeyDown={navigateFileRowsByArrow}>
          {observations.map((observation) => {
            const target = observation.target;
            const repoName =
              view.repos.find((repo) => repo.repoRoot === observation.root)?.repoName?.trim() ||
              "Unknown repository";
            const branch = observation.branch || "Detached HEAD";
            const expanded = !collapsedRoots.includes(observation.root);
            const failedRoot = Boolean(context?.rootErrors[observation.root]);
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
                    title={`${expanded ? "Collapse" : "Expand"} ${repoName} · ${branch}`}
                    aria-label={`${expanded ? "Collapse" : "Expand"} ${repoName} · ${branch}`}
                    onClick={() =>
                      changeReview({
                        collapsedRoots: expanded
                          ? [...collapsedRoots, observation.root]
                          : collapsedRoots.filter((root) => root !== observation.root),
                      })
                    }
                  >
                    <span className="diff-repo-toggle-main">
                      <span className="diff-repo-chevron" aria-hidden="true">
                        {expanded ? "▾" : "▸"}
                      </span>
                      <span className="diff-repo-title-block">
                        <span className="section-title no-margin">{repoName}</span>
                        <span className="diff-repo-branch">{branch}</span>
                      </span>
                    </span>
                  </button>
                </div>
                {expanded ? (
                  <div className="diff-repo-group-body">
                    <RepoChangeSize
                      observation={observation}
                      repoName={repoName}
                      revision={context?.revision ?? 0}
                      active={active}
                    />
                    {(["local", "branch"] as const).map((group) => {
                      const committed = group === "branch";
                      const { names, available, rows } = groupRows(
                        observation,
                        group,
                        visibleCount,
                      );
                      const lastKnown =
                        failedRoot || (committed && Boolean(observation.branchError && target));
                      const limited = committed
                        ? observation.branchLimited
                        : observation.localLimited;
                      const unconfirmed =
                        committed &&
                        target &&
                        !target.confirmed &&
                        target.source !== "Recorded base · unpublished branch";
                      if (
                        names.length === 0 &&
                        available &&
                        !lastKnown &&
                        !limited &&
                        !unconfirmed
                      ) {
                        return null;
                      }
                      return (
                        <section
                          key={group}
                          className="task-cockpit-comparison-group"
                          aria-label={committed ? "Committed" : "Uncommitted"}
                        >
                          <h3 className="section-title diff-subsection-title">
                            {committed ? "Committed" : "Uncommitted"} (
                            {available
                              ? `${names.length}${limited ? "+" : ""}`
                              : committed && context?.targetRequestId
                                ? "Checking"
                                : "Unavailable"}
                            ){lastKnown ? " · Last-known" : ""}
                            {limited ? " · incomplete" : ""}
                          </h3>
                          {committed ? (
                            <div className="task-cockpit-comparison-details">
                              {target ? (
                                <details>
                                  <summary>
                                    {target.reference.replace("refs/remotes/", "")}…
                                    {observation.branch} · {target.source}
                                    {target.confirmed ||
                                    target.source === "Recorded base · unpublished branch"
                                      ? ""
                                      : " · Last-known / unconfirmed"}
                                  </summary>
                                  <p>
                                    Target {target.sha.slice(0, 8)} · Remote currency unknown ·
                                    Conflicts: Unknown
                                  </p>
                                  <p>
                                    {target.repository} · merge-base {target.mergeBase.slice(0, 8)}{" "}
                                    → HEAD {observation.head.slice(0, 8)}
                                  </p>
                                  <p>
                                    Local ref observed{" "}
                                    {new Date(
                                      observation.retainedBranchObservedAt ??
                                        observation.observedAt,
                                    ).toISOString()}
                                    . Fetch time unknown. Refresh does not fetch.
                                  </p>
                                  {observation.branchError ? (
                                    <p>Refresh failed: {observation.branchError}</p>
                                  ) : null}
                                </details>
                              ) : (
                                <div>
                                  <p role="status">
                                    {context?.targetRequestId
                                      ? "Checking branch comparison"
                                      : "Branch comparison unavailable"}
                                  </p>
                                  {!context?.targetRequestId ? (
                                    <details>
                                      <summary>Why unavailable?</summary>
                                      <p>{observation.branchError}</p>
                                    </details>
                                  ) : null}
                                </div>
                              )}
                              {lastKnown ? <div role="status">Last-known comparison</div> : null}
                            </div>
                          ) : null}
                          {available && names.length > 0 ? (
                            <ul className="tree-list">
                              {rows.map((entry) => {
                                const identity = comparisonSelectionKey({
                                  root: observation.root,
                                  entry,
                                });
                                const { dir, filename } = splitFilePath(entry.path);
                                return (
                                  <li
                                    className="diff-file-list-item task-cockpit-comparison-row"
                                    key={identity}
                                  >
                                    <button
                                      type="button"
                                      className={`tree-button task-button diff-file-row${identity === selectedKey ? " active" : ""}`}
                                      aria-label={`${entry.path} · ${scopeLabels[entry.scope]}`}
                                      aria-pressed={identity === selectedKey}
                                      {...fileNavRowProps}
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
                                      onClick={() =>
                                        onRevealFile({
                                          path: `${observation.root}/${entry.path}`,
                                          repoRelativePath: entry.path,
                                          status: "",
                                        })
                                      }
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
                                        <path d="M9.5 7 7 9.5 4.5 7M7 4.5v5" />
                                      </svg>
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          ) : null}
                          {names.length > visibleCount ? (
                            <button
                              type="button"
                              onClick={() => changeReview({ visibleCount: visibleCount + 100 })}
                            >
                              Show more files
                            </button>
                          ) : null}
                        </section>
                      );
                    })}
                  </div>
                ) : null}
              </section>
            );
          })}
          {observations.some((o) => o.branchLimited || o.localLimited) ? (
            <p role="note">Limited to 500 comparisons per repository; counts are incomplete.</p>
          ) : null}
        </div>
      </section>
      <section className="task-cockpit-column task-cockpit-git-diff-column" ref={previewRef}>
        {message || (!selected && !observations.length) ? (
          <EmptyState
            title={message ?? (loading ? "Comparison pending" : "Comparison unavailable")}
            body={
              message
                ? "The cockpit will not guess from global dirty repositories."
                : loading
                  ? "Waiting for the first Git observation."
                  : "Refresh Git to retry."
            }
          />
        ) : (
          <TaskCockpitGitDiffPreviewPane
            selectedFile={selectedFile}
            originalContent={context?.content?.original ?? null}
            preview={context?.content?.preview}
            modifiedContent={context?.content?.modified ?? null}
            diffNotice={context?.content?.notice ?? null}
            isLoadingDiff={Boolean(context?.contentRequestId)}
            comparisonIdentity={selectedKey}
            reviewStatus={reviewStatus}
            unavailableReason={context?.contentError ?? undefined}
            provenance={
              accepted
                ? `Read at HEAD ${accepted.head.slice(0, 8)}${accepted.target && selectedEntry?.scope === "branch" ? ` · merge-base ${accepted.target.mergeBase.slice(0, 8)}` : ""} · ${new Date(accepted.observedAt).toISOString()}`
                : undefined
            }
            comparisonLabel={selectedEntry ? scopeLabels[selectedEntry.scope] : "Git"}
          />
        )}
      </section>
    </div>
  );
}
