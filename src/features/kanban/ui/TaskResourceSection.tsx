import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { TaskSummary } from "../../../types";
import type { KanbanRepository } from "../../../shared/kanban";
import type { GitRepoStatus } from "../../../shared/git";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import {
  gitRepositoryRevealed,
  gitRepositoryRevealDismissed,
} from "../../../store/slices/uiPrefsSlice";
import { selectReposWithChanges, gitRepositoryRevealReason } from "../../git/state/gitSelectors";
import { readSourceDirectory, sourceDirectoryMissing } from "../../../services/sourceBrowser";
import { readWorkspaceDirectory, workspaceDirectoryMissing } from "../../../services/workspace";
import { loadSourceDirectory, revealDirectoryInFileBrowser } from "../../workspace";
import {
  projectTaskSources,
  projectTaskLocalFolders,
  taskScratchPath,
  type TaskResource,
} from "../model/taskResources";

// Local presentation only: disabled controls keep their native semantics. A focusable
// explanation wrapper is used only when the control itself cannot receive focus.
function ResourceHint({
  id,
  text,
  focusLabel,
  children,
}: {
  id: string;
  text: string;
  focusLabel?: string;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLSpanElement>(null);
  const hovered = useRef(false);
  const [position, setPosition] = useState<{
    left: number;
    top: number;
    above: boolean;
    maxHeight: number;
  } | null>(null);
  const show = useCallback(() => {
    const rect = trigger.current?.getBoundingClientRect();
    if (!rect) return;
    const width = Math.min(360, window.innerWidth - 16);
    const above = rect.bottom + 180 > window.innerHeight && rect.top > window.innerHeight / 2;
    setPosition({
      left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)),
      top: above ? rect.top - 6 : rect.bottom + 6,
      above,
      maxHeight: Math.max(0, above ? rect.top - 14 : window.innerHeight - rect.bottom - 14),
    });
  }, []);
  const open = position !== null;
  useEffect(() => {
    if (!open) return;
    const dismiss = () => setPosition(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        dismiss();
      }
    };
    document.addEventListener("keydown", escape, true);
    // Focus may scroll a disabled-action explanation into view. Follow its
    // anchor rather than immediately dismissing the keyboard-opened hint.
    window.addEventListener("resize", show);
    window.addEventListener("scroll", show, true);
    return () => {
      document.removeEventListener("keydown", escape, true);
      window.removeEventListener("resize", show);
      window.removeEventListener("scroll", show, true);
    };
  }, [open, show]);
  return (
    <span
      ref={trigger}
      className="task-resource-hint"
      tabIndex={focusLabel ? 0 : undefined}
      role={focusLabel ? "group" : undefined}
      aria-label={focusLabel}
      aria-describedby={focusLabel ? id : undefined}
      onMouseEnter={() => {
        hovered.current = true;
        show();
      }}
      onMouseLeave={() => {
        hovered.current = false;
        if (!trigger.current?.contains(document.activeElement)) setPosition(null);
      }}
      onFocus={show}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget) && !hovered.current)
          setPosition(null);
      }}
    >
      {children}
      <span id={id} hidden>
        {text}
      </span>
      {position &&
        createPortal(
          <span
            role="tooltip"
            className="task-resource-tooltip"
            style={{
              left: position.left,
              top: position.top,
              transform: position.above ? "translateY(-100%)" : undefined,
              maxHeight: `min(45vh, ${position.maxHeight}px)`,
            }}
          >
            {text}
          </span>,
          document.body,
        )}
    </span>
  );
}

/** Keep useful bounded diagnostics without presenting exception wrappers or dumps. */
function calmDiagnostic(error: unknown): string {
  const detail = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (detail.trimStart().startsWith("{") || detail.trimStart().startsWith("[")) return "";
  return detail
    .replace(/^(?:Error:\s*)+/i, "")
    .split(/[\r\n]/)[0]
    .slice(0, 240)
    .trim();
}

const SOURCES_ROOT = "pivan:sources";
// Only in-flight reads are shared; no permanent inventory, polling or recursive enumeration.
type DirectoryObservation = { missing: boolean; reason: string | null };
const pendingReads = new Map<string, Promise<DirectoryObservation>>();
function inspectDirectory(
  root: string,
  row: Pick<TaskResource, "role" | "source" | "path">,
): Promise<DirectoryObservation> {
  const key = JSON.stringify([root, row.source?.path, row.path]);
  const pending = pendingReads.get(key);
  if (pending) return pending;
  const read = (async () => {
    // Parent membership rejects aliases/non-directories before enabling the new local shortcuts.
    // Native reads canonicalize ancestors, so an aliased parent cannot advertise this exact path.
    if (row.role === "Artifacts" || row.role === "Legacy content") {
      const entries = await readWorkspaceDirectory(row.path!.slice(0, row.path!.lastIndexOf("/")));
      if (!entries.some((entry) => entry.path === row.path && entry.isDirectory))
        throw new Error("This folder is missing or cannot be browsed in Workspace.");
    }
    return row.source
      ? readSourceDirectory(row.source.path, row.path!)
      : readWorkspaceDirectory(row.path!);
  })()
    .then(
      () => ({ missing: false, reason: null }),
      async (error: unknown) => {
        // A failed read is not absence. The bounded native observation rejects
        // aliases/files/denial and cannot confer browsing or navigation authority.
        const missing = await (
          row.source
            ? sourceDirectoryMissing(row.source.path)
            : workspaceDirectoryMissing(root, row.path!)
        ).catch(() => false);
        const detail = calmDiagnostic(error);
        return {
          missing: missing === true,
          reason:
            detail === "This folder is missing or cannot be browsed in Workspace."
              ? detail
              : `This folder cannot be browsed right now.${detail ? ` ${detail}` : " Refresh resources to check again."}`,
        };
      },
    )
    .finally(() => pendingReads.delete(key));
  pendingReads.set(key, read);
  return read;
}

/** Presentation remembers only a completed failure, never a second catalog/inventory.
 * Canonical owners clear errors at request start; pending alone must not imply recovery.
 */
function useCompletedFailure(key: string, pending: boolean, error: string | null) {
  const [completed, setCompleted] = useState({ key, error: pending ? null : error });
  if (completed.key !== key || (!pending && completed.error !== error))
    setCompleted({ key, error: pending ? null : error });
  return pending ? (completed.key === key ? completed.error : null) : error;
}

/** A shallow check belongs to one exact target, not the section's request phase.
 * Unmount/identity change rejects late results; explicit refresh rechecks even failures.
 */
function InspectedTaskResource({
  root,
  row,
  refreshVersion,
  children,
}: {
  root: string | null;
  row: TaskResource;
  refreshVersion: number;
  children: (reason: string | null) => ReactNode;
}) {
  const targetKey = JSON.stringify([root, row.path, row.source, row.branch, row.role]);
  const target = useMemo(() => {
    const [workspaceRoot, path, source, branch, role] = JSON.parse(targetKey) as [
      string | null,
      TaskResource["path"],
      TaskResource["source"],
      TaskResource["branch"],
      TaskResource["role"],
    ];
    return { root: workspaceRoot, row: { path, source, branch, role } };
  }, [targetKey]);
  const [observation, setObservation] = useState<(DirectoryObservation & { key: string }) | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    if (target.root && target.row.path)
      void inspectDirectory(target.root, target.row).then((result) => {
        if (active) setObservation({ key: targetKey, ...result });
      });
    return () => {
      active = false;
    };
  }, [target, targetKey, refreshVersion]);
  // Keep this inspector mounted even with no card so refresh/recreation can recover.
  // Association failures are not physical absence and keep their diagnostics.
  if (!row.reason && observation?.key === targetKey && observation.missing) return null;
  // Legacy content is a read-only transition shortcut, never a new destination.
  // Do not advertise it until an existing safe directory has been observed.
  if (row.role === "Legacy content" && (!observation || observation.key !== targetKey)) return null;
  return children(
    row.reason ??
      (observation?.key === targetKey ? observation.reason : "Checking directory availability…"),
  );
}

export function TaskResourceSection({
  task,
  repositories,
  inventory,
  onRefreshInventory,
}: {
  task: TaskSummary;
  repositories: readonly KanbanRepository[];
  inventory: { phase: string; error: string | null; statuses: GitRepoStatus[] | null };
  onRefreshInventory: () => void;
}) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const changedRepos = useAppSelector(selectReposWithChanges);
  const summary = useAppSelector((state) => state.workspace.summary);
  const source = useAppSelector((state) => state.sourceBrowser);
  const root = summary?.root ?? null;
  const scratch = taskScratchPath(summary, task);
  const localFoldersKey = JSON.stringify(projectTaskLocalFolders(summary, task));
  const localFolders = useMemo(
    () => JSON.parse(localFoldersKey) as TaskResource[],
    [localFoldersKey],
  );
  // PR/CI/base bookkeeping does not affect checkout association.
  const repositoryKey = JSON.stringify(
    repositories.map(({ name, featureBranch }) => ({ name, featureBranch })),
  );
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
  const contextKey = JSON.stringify([root, task.path, repositoryKey]);
  const inventoryError = useCompletedFailure(
    contextKey,
    inventory.phase === "loading",
    inventory.phase === "failed" ? (inventory.error ?? "Git inventory check failed.") : null,
  );
  const resourceInventory = useMemo(
    () => ({
      ...(JSON.parse(inventoryKey) as Parameters<typeof projectTaskSources>[2]),
      ...(inventoryError ? { phase: "failed", error: inventoryError } : {}),
    }),
    [inventoryKey, inventoryError],
  );
  const descriptionPrefix = useId();
  const [refreshVersion, setRefreshVersion] = useState(0);
  const revealController = useRef<AbortController | null>(null);
  const catalogError = useCompletedFailure(
    contextKey,
    Boolean(source.requests[SOURCES_ROOT]),
    source.errors[SOURCES_ROOT] ?? null,
  );
  const catalogReason = !root
    ? "No workspace selected."
    : catalogError
      ? `The source catalog could not be checked. ${calmDiagnostic(catalogError)}`
      : !source.catalogLoaded
        ? "Loading admitted source catalog…"
        : null;
  const rows = useMemo(
    () => [
      ...projectTaskSources(repositoryRecords, source.catalog, resourceInventory, catalogReason),
      ...localFolders,
    ],
    [repositoryRecords, source.catalog, resourceInventory, catalogReason, localFolders],
  );
  // Repeated repositories need a visible branch, not only a hover/accessible hint.
  const repeatedWorktreeRepositories = useMemo(() => {
    const branches = new Map<string | null, Set<string | null>>();
    for (const row of rows)
      if (row.role === "Worktree")
        branches.set(row.repository, (branches.get(row.repository) ?? new Set()).add(row.branch));
    return new Set([...branches].filter(([, set]) => set.size > 1).map(([name]) => name));
  }, [rows]);
  // Navigation lifetime follows association, not freshness/availability-only churn.
  const identity = JSON.stringify([
    root,
    task.path,
    repositoryKey,
    rows.map(({ reason: _reason, ...row }) => row),
  ]);
  const revealIdentity = JSON.stringify([identity, rows.map(({ reason }) => reason)]);
  const [revealResult, setRevealResult] = useState<{
    identity: string;
    id: string;
    error: string | null;
  } | null>(null);

  useEffect(() => {
    if (root) void dispatch(loadSourceDirectory({ path: SOURCES_ROOT }));
  }, [dispatch, root, task.path, repositoryKey, refreshVersion]);

  useEffect(() => {
    const controller = new AbortController();
    revealController.current = controller;
    return () => revealController.current?.abort();
  }, [revealIdentity]);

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
      catalogError ||
      inventoryError ||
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
    if (
      !root ||
      !row.path ||
      store.getState().workspace.summary?.root !== root ||
      !taskScratchPath(store.getState().workspace.summary, task)
    )
      return;
    revealController.current?.abort();
    const controller = new AbortController();
    revealController.current = controller;
    setRevealResult({ identity: revealIdentity, id: row.id, error: null });
    try {
      await dispatch(
        revealDirectoryInFileBrowser(
          row.source
            ? { workspaceRoot: root, path: row.path, source: row.source, branch: row.branch }
            : { workspaceRoot: root, path: row.path },
          { signal: controller.signal },
        ),
      ).unwrap();
      if (!controller.signal.aborted) setRevealResult(null);
    } catch (error) {
      if (!controller.signal.aborted)
        setRevealResult({
          identity: revealIdentity,
          id: row.id,
          error: `Reveal failed: ${error instanceof Error ? error.message : JSON.stringify(error)}`,
        });
    }
  };
  return (
    <section className="kanban-detail-section kanban-task-resources" aria-label="Task resources">
      <div className="task-resource-header">
        <h3>Task resources</h3>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => {
            setRefreshVersion((version) => version + 1);
            setRevealResult((result) => (result?.error ? null : result));
            onRefreshInventory();
          }}
          disabled={!root}
        >
          Refresh resources
        </button>
      </div>
      <ul className="kanban-detail-list task-resource-list" role="list">
        {rows.map((row) => (
          <InspectedTaskResource
            key={JSON.stringify([root, task.path, row.id, row.branch, row.source])}
            root={root}
            row={row}
            refreshVersion={refreshVersion}
          >
            {(availabilityReason) => {
              const result =
                revealResult?.identity === revealIdentity && revealResult.id === row.id
                  ? revealResult
                  : null;
              const reason = availabilityReason ?? result?.error;
              const gitReason =
                (!scratch ? "Task is not present in the selected workspace." : null) ??
                availabilityReason ??
                gitRepositoryRevealReason(changedRepos, row.path);
              const label = [
                ...new Set(
                  [
                    row.repository,
                    row.role,
                    row.role === "Worktree" ? row.branch : null,
                    row.source?.kind === "worktree" ? row.source.name : null,
                  ].filter(Boolean),
                ),
              ].join(" · ");
              const identityHint = [
                `Repository: ${row.repository || "not recorded"}`,
                `Branch: ${row.branch || "not recorded or uncertain"}`,
                row.source?.name && row.source.name !== row.branch
                  ? `Checkout: ${row.source.name}`
                  : null,
                row.path,
              ]
                .filter(Boolean)
                .join("\n");
              const descriptionId = `${descriptionPrefix}-${encodeURIComponent(row.id)}`;
              const revealName = `Reveal ${label} in ${row.role === "Primary clone" || row.role === "Worktree" ? "Sources" : "Workspace"}${row.path ? `: ${row.path}` : ""}`;
              const gitName = `Open ${label} in Git view${row.path ? `: ${row.path}` : ""}`;
              const revealDisabled = Boolean(reason) || Boolean(result && !result.error);
              return (
                <li key={row.id} className="kanban-detail-field">
                  <div className="task-resource-heading">
                    {row.role === "Worktree" ? (
                      <ResourceHint
                        id={`${descriptionId}-identity`}
                        text={identityHint}
                        focusLabel={`Worktree details: ${label}${row.path ? `: ${row.path}` : ""}`}
                      >
                        <strong className="task-resource-label">Worktree</strong>
                      </ResourceHint>
                    ) : (
                      <strong className="task-resource-label">{label}</strong>
                    )}
                    <div className="task-resource-actions">
                      {row.role === "Worktree" ? (
                        <ResourceHint
                          id={`${descriptionId}-git`}
                          text={
                            gitReason
                              ? calmDiagnostic(gitReason) ||
                                "Git view is unavailable. Refresh resources to check again."
                              : "Show and expand this checkout in the sidebar Git view."
                          }
                          focusLabel={gitReason ? `${gitName} — unavailable` : undefined}
                        >
                          <button
                            type="button"
                            className="secondary-button compact-button"
                            aria-label={gitName}
                            aria-describedby={`${descriptionId}-git`}
                            disabled={Boolean(gitReason)}
                            onClick={() => openGitView(row)}
                          >
                            Open in Git view
                          </button>
                        </ResourceHint>
                      ) : null}
                      <ResourceHint
                        id={descriptionId}
                        text={
                          reason
                            ? calmDiagnostic(reason) ||
                              "This action is unavailable. Refresh resources to check again."
                            : result
                              ? "Revealing this folder…"
                              : "Reveal this folder in the file tree."
                        }
                        focusLabel={revealDisabled ? `${revealName} — unavailable` : undefined}
                      >
                        <button
                          type="button"
                          className="secondary-button compact-button"
                          aria-label={revealName}
                          aria-describedby={descriptionId}
                          disabled={revealDisabled}
                          onClick={() => void reveal(row)}
                        >
                          {result && !result.error ? "Revealing…" : "Reveal in tree"}
                        </button>
                      </ResourceHint>
                    </div>
                  </div>
                  {row.role === "Worktree" && repeatedWorktreeRepositories.has(row.repository) ? (
                    <p className="task-resource-branch">
                      {row.branch ?? "No feature branch recorded"}
                    </p>
                  ) : null}
                  {row.path ? (
                    <p className="kanban-branch-muted">
                      <span className="task-resource-path">{row.path}</span>
                    </p>
                  ) : null}
                  {result?.error ? (
                    <p className="task-resource-failure" role="status">
                      {result.error} Refresh resources to check again.
                    </p>
                  ) : null}
                </li>
              );
            }}
          </InspectedTaskResource>
        ))}
      </ul>
    </section>
  );
}
