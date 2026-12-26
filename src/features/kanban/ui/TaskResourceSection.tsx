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
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { gitRepositoryRevealDismissed } from "../../../store/slices/uiPrefsSlice";
import { selectReposWithChanges, gitRepositoryRevealReason } from "../../git/state/gitSelectors";
import { loadSourceDirectory } from "../../workspace";
import {
  calmDiagnostic,
  closeTaskResources,
  observeTaskResources,
  refreshTaskResources,
  SOURCES_ROOT,
  taskResourceAvailability,
  userOpenTaskResourceInGit,
  userRevealTaskResource,
} from "../state/taskResourceThunks";
import {
  projectTaskSources,
  projectTaskLocalFolders,
  taskScratchPath,
  type TaskResource,
} from "../model/taskResources";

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

function useCompletedFailure(key: string, pending: boolean, error: string | null) {
  const [completed, setCompleted] = useState({ key, error: pending ? null : error });
  if (completed.key !== key || (!pending && completed.error !== error))
    setCompleted({ key, error: pending ? null : error });
  return pending ? (completed.key === key ? completed.error : null) : error;
}

export function TaskResourceSection({
  task,
  repositories,
  inventory,
  onRefreshInventory,
  renderWithFailures,
}: {
  task: TaskSummary;
  repositories: readonly KanbanRepository[];
  inventory: { phase: string; error: string | null; statuses: GitRepoStatus[] | null };
  onRefreshInventory: () => void;
  renderWithFailures?: (section: ReactNode, failures: string[]) => ReactNode;
}) {
  const dispatch = useAppDispatch();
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
  const repositoryKey = JSON.stringify(
    repositories.map(({ name, featureBranch }) => ({ name, featureBranch })),
  );
  const repositoryRecords = useMemo(
    () => JSON.parse(repositoryKey) as KanbanRepository[],
    [repositoryKey],
  );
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
  const section = useAppSelector((state) => {
    const resource = state.taskResources[descriptionPrefix];
    return resource?.root === root && resource.taskPath === task.path ? resource : undefined;
  });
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
  const repeatedWorktreeRepositories = useMemo(() => {
    const branches = new Map<string | null, Set<string | null>>();
    for (const row of rows)
      if (row.role === "Worktree")
        branches.set(row.repository, (branches.get(row.repository) ?? new Set()).add(row.branch));
    return new Set([...branches].filter(([, set]) => set.size > 1).map(([name]) => name));
  }, [rows]);
  const identity = JSON.stringify([
    root,
    task.path,
    repositoryKey,
    rows.map(({ reason: _reason, ...row }) => row),
  ]);
  const revealIdentity = JSON.stringify([identity, rows.map(({ reason }) => reason)]);
  useEffect(() => {
    if (root) void dispatch(loadSourceDirectory({ path: SOURCES_ROOT }));
  }, [dispatch, root, task.path, repositoryKey]);

  useLayoutEffect(
    () => () => dispatch(closeTaskResources(descriptionPrefix)),
    [dispatch, descriptionPrefix],
  );

  useLayoutEffect(() => {
    void dispatch(
      observeTaskResources({
        owner: descriptionPrefix,
        root,
        taskPath: task.path,
        revealIdentity,
        rows,
      }),
    );
  }, [dispatch, descriptionPrefix, root, task.path, revealIdentity, rows]);

  useLayoutEffect(
    () => () => {
      dispatch(gitRepositoryRevealDismissed({ taskPath: task.path }));
    },
    [dispatch, identity, task.path],
  );

  const resources = (
    <section className="kanban-detail-section kanban-task-resources" aria-label="Task resources">
      <div className="task-resource-header">
        <h3>Task resources</h3>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => {
            void dispatch(refreshTaskResources(descriptionPrefix));
            onRefreshInventory();
          }}
          disabled={!root}
        >
          Refresh resources
        </button>
      </div>
      <ul className="kanban-detail-list task-resource-list" role="list">
        {rows.map((row) => {
          const { hidden, reason: availabilityReason } = taskResourceAvailability(section, row);
          if (hidden) return null;
          const result =
            section?.revealIdentity === revealIdentity && section.reveal?.rowId === row.id
              ? section.reveal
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
            <li
              key={JSON.stringify([root, task.path, row.id, row.branch, row.source])}
              className="kanban-detail-field"
            >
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
                        onClick={() =>
                          dispatch(
                            userOpenTaskResourceInGit({
                              root,
                              task,
                              row,
                              repositories: repositoryRecords,
                              catalogError,
                              inventoryError,
                            }),
                          )
                        }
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
                      onClick={() =>
                        void dispatch(
                          userRevealTaskResource({
                            owner: descriptionPrefix,
                            root,
                            task,
                            row,
                          }),
                        )
                      }
                    >
                      {result && !result.error ? "Revealing…" : "Reveal in tree"}
                    </button>
                  </ResourceHint>
                </div>
              </div>
              {row.role === "Worktree" && repeatedWorktreeRepositories.has(row.repository) ? (
                <p className="task-resource-branch">{row.branch ?? "No feature branch recorded"}</p>
              ) : null}
              {row.path ? (
                <p className="kanban-branch-muted">
                  <span className="task-resource-path">{row.path}</span>
                </p>
              ) : null}
              {result?.error && !renderWithFailures ? (
                <p className="task-resource-failure" role="status">
                  {result.error} Refresh resources to check again.
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
  if (!renderWithFailures) return resources;

  const failures = [
    catalogError ? `Source catalog unavailable. ${calmDiagnostic(catalogError)}` : null,
    inventoryError ? `Resource Git inventory unavailable. ${calmDiagnostic(inventoryError)}` : null,
    section?.revealIdentity === revealIdentity ? section?.reveal?.error : null,
    ...Object.values(section?.observations ?? {}).map(({ target, result }) =>
      result && !result.missing && result.reason ? `${target.role}: ${result.reason}` : null,
    ),
  ].filter((reason): reason is string => Boolean(reason));
  return renderWithFailures(resources, failures);
}
