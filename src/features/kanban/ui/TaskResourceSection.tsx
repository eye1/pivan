import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { TaskSummary } from "../../../types";
import type { KanbanRepository } from "../../../shared/kanban";
import type { GitRepoStatus } from "../../../shared/git";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import {
  gitRepositoryRevealed,
  gitRepositoryRevealDismissed,
} from "../../../store/slices/uiPrefsSlice";
import { selectReposWithChanges, gitRepositoryRevealReason } from "../../git/state/gitSelectors";
import { readSourceDirectory } from "../../../services/sourceBrowser";
import { readWorkspaceDirectory } from "../../../services/workspace";
import { loadSourceDirectory, revealDirectoryInFileBrowser } from "../../workspace";
import { projectTaskSources, taskScratchPath, type TaskResource } from "../model/taskResources";

const SOURCES_ROOT = "pivan:sources";
// Only in-flight reads are shared; no permanent inventory, polling or recursive enumeration.
const pendingReads = new Map<string, Promise<string | null>>();
function inspectDirectory(root: string, row: TaskResource): Promise<string | null> {
  const key = JSON.stringify([root, row.source?.path, row.path]);
  const pending = pendingReads.get(key);
  if (pending) return pending;
  const read = (
    row.source ? readSourceDirectory(row.source.path, row.path!) : readWorkspaceDirectory(row.path!)
  )
    .then(
      () => null,
      (error: unknown) => `Unavailable: ${String(error)}`,
    )
    .finally(() => pendingReads.delete(key));
  pendingReads.set(key, read);
  return read;
}

export function TaskResourceSection({
  task,
  repositories,
  inventory,
}: {
  task: TaskSummary;
  repositories: readonly KanbanRepository[];
  inventory: { phase: string; error: string | null; statuses: GitRepoStatus[] | null };
}) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const changedRepos = useAppSelector(selectReposWithChanges);
  const summary = useAppSelector((state) => state.workspace.summary);
  const source = useAppSelector((state) => state.sourceBrowser);
  const root = summary?.root ?? null;
  const scratch = taskScratchPath(summary, task);
  const repositoryKey = JSON.stringify(repositories);
  const repositoryRecords = useMemo(
    () => JSON.parse(repositoryKey) as KanbanRepository[],
    [repositoryKey],
  );
  // Dirty-file/upstream updates do not invalidate resource identity or trigger directory reads.
  const inventoryKey = JSON.stringify({
    phase: inventory.phase,
    error: inventory.error,
    statuses:
      inventory.statuses?.map(({ repoRoot, repoName, branch, rootKind }) => ({
        repoRoot,
        repoName,
        branch,
        rootKind,
      })) ?? null,
  });
  const resourceInventory = useMemo(
    () => JSON.parse(inventoryKey) as Parameters<typeof projectTaskSources>[2],
    [inventoryKey],
  );
  const descriptionPrefix = useId();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const revealController = useRef<AbortController | null>(null);
  const catalogReason = !root
    ? "No workspace selected."
    : source.requests[SOURCES_ROOT]
      ? "Loading admitted source catalog…"
      : source.errors[SOURCES_ROOT]
        ? `Source catalog unavailable: ${source.errors[SOURCES_ROOT]}`
        : !source.catalogLoaded
          ? "Loading admitted source catalog…"
          : null;
  const rows = useMemo(
    () => [
      ...projectTaskSources(repositoryRecords, source.catalog, resourceInventory, catalogReason),
      {
        id: "scratch",
        role: "Scratch" as const,
        repository: null,
        branch: null,
        path: scratch,
        reason: scratch ? null : "Canonical task scratch identity unavailable.",
      },
    ],
    [repositoryRecords, source.catalog, resourceInventory, catalogReason, scratch],
  );
  // Identity includes evidence used for association, not only the selected tree target.
  const identity = JSON.stringify([root, task.path, repositoryKey, rows, refreshVersion]);
  const [observation, setObservation] = useState<{
    identity: string;
    reasons: Record<string, string | null>;
  }>({ identity: "", reasons: {} });
  const [revealResult, setRevealResult] = useState<{
    identity: string;
    id: string;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (root) void dispatch(loadSourceDirectory({ path: SOURCES_ROOT }));
  }, [dispatch, root, task.path, repositoryKey, refreshVersion]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    revealController.current = controller;
    const candidates = rows.filter((row) => row.path && !row.reason);
    if (root)
      void Promise.all(
        candidates.map(async (row) => [row.id, await inspectDirectory(root, row)] as const),
      ).then((results) => {
        if (active) setObservation({ identity, reasons: Object.fromEntries(results) });
      });
    return () => {
      active = false;
      revealController.current?.abort();
    };
  }, [root, rows, identity]);

  useLayoutEffect(
    () => () => {
      dispatch(gitRepositoryRevealDismissed({ taskPath: task.path }));
    },
    [dispatch, identity, task.path],
  );

  const openGitView = (row: TaskResource) => {
    const state = store.getState();
    // Gesture-time checks use current admitted facts, not a previously rendered enabled button.
    if (
      !root ||
      state.workspace.summary?.root !== root ||
      !taskScratchPath(state.workspace.summary, task) ||
      state.sourceBrowser.requests[SOURCES_ROOT] ||
      state.sourceBrowser.errors[SOURCES_ROOT] ||
      !state.sourceBrowser.catalogLoaded ||
      gitRepositoryRevealReason(selectReposWithChanges(state), row.path)
    )
      return;
    const current = projectTaskSources(
      repositoryRecords,
      state.sourceBrowser.catalog,
      state.git.inventory,
      null,
    ).find((candidate) => candidate.id === row.id && candidate.path === row.path);
    if (!current || current.reason || !current.path || current.role !== "Worktree") return;
    dispatch(
      gitRepositoryRevealed({ workspaceRoot: root, taskPath: task.path, repoRoot: current.path }),
    );
  };

  const reveal = async (row: TaskResource) => {
    if (!root || !row.path) return;
    revealController.current?.abort();
    const controller = new AbortController();
    revealController.current = controller;
    setRevealResult({ identity, id: row.id, error: null });
    try {
      await dispatch(
        revealDirectoryInFileBrowser(
          { workspaceRoot: root, path: row.path, source: row.source, branch: row.branch },
          { signal: controller.signal },
        ),
      ).unwrap();
      if (!controller.signal.aborted) setRevealResult(null);
    } catch (error) {
      if (!controller.signal.aborted)
        setRevealResult({
          identity,
          id: row.id,
          error: `Reveal failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
        });
    }
  };
  return (
    <section className="kanban-detail-section kanban-task-resources" aria-label="Task resources">
      <h3>Task resources</h3>
      <button
        type="button"
        className="secondary-button compact-button"
        onClick={() => setRefreshVersion((version) => version + 1)}
        disabled={!root || Boolean(source.requests[SOURCES_ROOT])}
      >
        Refresh resources
      </button>
      <ul className="kanban-detail-list task-resource-list">
        {rows.map((row) => {
          const result =
            revealResult?.identity === identity && revealResult.id === row.id ? revealResult : null;
          const availabilityReason =
            row.reason ??
            (observation.identity !== identity || !(row.id in observation.reasons)
              ? "Checking directory availability…"
              : observation.reasons[row.id]);
          const reason = availabilityReason ?? result?.error;
          const gitReason =
            (!scratch ? "Task is not present in the selected workspace." : null) ??
            availabilityReason ??
            gitRepositoryRevealReason(changedRepos, row.path);
          const label = [
            row.repository,
            row.role,
            row.role === "Worktree" ? row.branch : null,
            row.source?.kind === "worktree" ? row.source.name : null,
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <li key={row.id}>
              <div className="task-resource-heading">
                <strong>{label}</strong>
                <div className="task-resource-actions">
                  <button
                    type="button"
                    className="secondary-button compact-button"
                    aria-label={`Reveal ${label} in ${row.role === "Scratch" ? "Workspace" : "Sources"}${row.path ? `: ${row.path}` : ""}`}
                    aria-describedby={`${descriptionPrefix}-${encodeURIComponent(row.id)}`}
                    disabled={Boolean(reason) || Boolean(result && !result.error)}
                    onClick={() => void reveal(row)}
                  >
                    {result && !result.error ? "Revealing…" : "Reveal in tree"}
                  </button>
                  {row.role === "Worktree" ? (
                    <>
                      <button
                        type="button"
                        className="secondary-button compact-button"
                        aria-label={`Open ${label} in Git view${row.path ? `: ${row.path}` : ""}`}
                        aria-describedby={`${descriptionPrefix}-${encodeURIComponent(row.id)}-git`}
                        title={gitReason ?? "Show and expand this checkout in the sidebar Git view"}
                        disabled={Boolean(gitReason)}
                        onClick={() => openGitView(row)}
                      >
                        Open in Git view
                      </button>
                      <span id={`${descriptionPrefix}-${encodeURIComponent(row.id)}-git`} hidden>
                        {gitReason ?? "Show and expand this checkout in the sidebar Git view."}
                      </span>
                    </>
                  ) : null}
                </div>
              </div>
              <p
                id={`${descriptionPrefix}-${encodeURIComponent(row.id)}`}
                className="kanban-branch-muted"
              >
                {row.path ? <span className="task-resource-path">{row.path}</span> : null}
                {reason ? (
                  <span>
                    {row.path ? " — " : ""}
                    {reason}
                  </span>
                ) : null}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
