import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { TaskSummary } from "../../../types";
import type { KanbanRepository } from "../../../shared/kanban";
import type { GitRepoStatus } from "../../../shared/git";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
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
          const reason =
            row.reason ??
            result?.error ??
            (observation.identity !== identity || !(row.id in observation.reasons)
              ? "Checking directory availability…"
              : observation.reasons[row.id]);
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
