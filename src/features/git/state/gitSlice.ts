import { createSlice, type PayloadAction } from "@reduxjs/toolkit";
import type { WorkspaceGitBackgroundSnapshot } from "../../../shared/gitBackground";
import type { GitPreview } from "../../../types/gitPreview";
import type {
  MultiRepoGitStatus,
  GitComparisonContext,
  GitComparisonInvalidation,
  GitComparison,
  GitComparisonContent,
  GitComparisonSelection,
} from "../../../shared/git";
import { comparisonSelectionKey } from "../../../shared/git";
import { projectGitChanges, type GitStatusInventory } from "../domain/gitInventory";
import { workspaceLoaded, summaryRefreshed } from "../../workspace/state/workspaceSlice";

import type { GitSyncDiagnostic } from "../../../shared/git";
import { workspaceAutoSyncRequested } from "../../../store/slices/uiPrefsSlice";

interface DetailsGitObservation {
  inventory: GitStatusInventory;
  associationKey: string;
  requestId: string | null;
}

/** @public */
export interface GitState {
  comparisonContexts: Record<string, GitComparisonContext>;
  comparisonResults: {
    contextId: string;
    key: string;
    content: GitComparisonContent;
    observation: GitComparison;
    estimatedBytes: number;
  }[];
  nativeBackground: WorkspaceGitBackgroundSnapshot | null;
  inventory: GitStatusInventory;
  workspaceRoot: string | null;
  workspaceGeneration: number;
  detailsObservations: Record<string, DetailsGitObservation>;
  allReposGitStatus: MultiRepoGitStatus | null;
  selectedDiffPath: string | null;
  diffOriginalContent: string | null;
  diffModifiedContent: string | null;
  diffPreview: GitPreview | null;
  isLoadingAllReposGitStatus: boolean;
  isLoadingDiff: boolean;
  diffRequestId: string | null;
  diffNotice: string | null;
  pendingGitSyncPaths: string[];
  isGitSyncRunning: boolean;
  lastGitSyncAttemptAt: number | null;
  currentGitSyncDiagnostic: GitSyncDiagnostic | null;
}

const initialState: GitState = {
  comparisonContexts: {},
  comparisonResults: [],
  nativeBackground: null,
  inventory: { statuses: null, phase: "unknown", error: null },
  workspaceRoot: null,
  workspaceGeneration: 0,
  detailsObservations: {},
  allReposGitStatus: null,
  selectedDiffPath: null,
  diffOriginalContent: null,
  diffModifiedContent: null,
  diffPreview: null,
  isLoadingAllReposGitStatus: false,
  isLoadingDiff: false,
  diffRequestId: null,
  diffNotice: null,
  pendingGitSyncPaths: [],
  isGitSyncRunning: false,
  lastGitSyncAttemptAt: null,
  currentGitSyncDiagnostic: null,
};

function areRepoStatusesEqual(a: MultiRepoGitStatus | null, b: MultiRepoGitStatus): boolean {
  if (a === null) return false;
  if (a.length !== b.length) return false;
  return a.every((repoA, i) => {
    const repoB = b[i];
    if (repoA.repoRoot !== repoB.repoRoot) return false;
    if (repoA.displayName !== repoB.displayName) return false;
    if (repoA.rootKind !== repoB.rootKind) return false;
    if (repoA.rootKindLabel !== repoB.rootKindLabel) return false;
    if (repoA.repoName !== repoB.repoName) return false;
    if (repoA.worktreeName !== repoB.worktreeName) return false;
    if (repoA.branch !== repoB.branch) return false;
    if (repoA.upstream !== repoB.upstream) return false;
    if (repoA.aheadBy !== repoB.aheadBy) return false;
    if (repoA.behindBy !== repoB.behindBy) return false;
    if (repoA.files.length !== repoB.files.length) return false;
    return repoA.files.every((fileA, j) => {
      const fileB = repoB.files[j];
      return fileA.path === fileB.path && fileA.status === fileB.status;
    });
  });
}

function nextSelectedDiffPath(
  currentPath: string | null,
  statuses: MultiRepoGitStatus,
): string | null {
  const files = statuses.flatMap((repo) => repo.files);
  if (files.length === 0) {
    return null;
  }
  if (currentPath && files.some((file) => file.path === currentPath)) {
    return currentPath;
  }
  return files[0]?.path ?? null;
}

function markGitSyncPaths(state: GitState, paths: string[]): void {
  if (paths.length === 0) return;
  const pending = new Set(state.pendingGitSyncPaths);
  for (const path of paths) {
    if (!pending.has(path)) {
      pending.add(path);
      state.pendingGitSyncPaths.push(path);
    }
  }
}

function selectDiffPath(state: GitState, path: string | null): void {
  if (state.selectedDiffPath === path) return;
  state.selectedDiffPath = path;
  state.diffOriginalContent = null;
  state.diffModifiedContent = null;
  state.diffPreview = null;
  state.diffNotice = null;
  state.diffRequestId = null;
  state.isLoadingDiff = false;
}

function invalidateRoot(context: GitComparisonContext, root: string, path: string | null) {
  context.invalidationRevision += 1;
  if (context.dirtyRoots === null) return;
  const previous = context.dirtyRoots[root];
  if (previous === null) return;
  context.dirtyRoots[root] =
    path === null || (previous?.length ?? 0) >= 500
      ? null
      : [...new Set([...(previous ?? []), path])];
}

function samePinnedComparison(a: GitComparison | null, b: GitComparison) {
  return Boolean(
    a &&
    a.root === b.root &&
    a.branch === b.branch &&
    a.head === b.head &&
    a.target &&
    b.target &&
    a.target.repository === b.target.repository &&
    a.target.reference === b.target.reference &&
    a.target.sha === b.target.sha &&
    a.target.mergeBase === b.target.mergeBase,
  );
}

function receiveInventory(state: GitState, statuses: MultiRepoGitStatus) {
  for (const context of Object.values(state.comparisonContexts)) {
    if (!context.active) continue;
    for (const { root } of context.observations) {
      const relevant = (items: MultiRepoGitStatus | null) =>
        (items ?? []).filter((item) => item.repoRoot === root);
      if (!areRepoStatusesEqual(relevant(state.inventory.statuses), relevant(statuses)))
        invalidateRoot(context, root, null);
    }
  }
  if (!areRepoStatusesEqual(state.inventory.statuses, statuses)) {
    state.inventory.statuses = statuses;
  }
  state.inventory.phase = "ready";
  state.inventory.error = null;
}

function selectComparison(state: GitState, contextId: string, selected: GitComparisonSelection) {
  const context = state.comparisonContexts[contextId];
  if (
    context.selected &&
    comparisonSelectionKey(context.selected) === comparisonSelectionKey(selected)
  )
    return;
  context.selected = selected;
  context.review.viewport.viewerTop = 0;
  context.review.viewport.viewerLeft = 0;
  const key = comparisonSelectionKey(selected);
  const retained = state.comparisonResults.find(
    (item) => item.contextId === contextId && item.key === key,
  );
  context.content = null;
  context.contentObservation = null;
  if (retained) {
    state.comparisonResults = state.comparisonResults.filter((item) => item !== retained);
    state.comparisonResults.push(retained);
  }
  context.contentError = null;
  context.contentKey = null;
  context.selectionRevision += 1;
}

export const gitSlice = createSlice({
  name: "git",
  initialState,
  reducers: {
    comparisonOpened(
      state,
      action: PayloadAction<string | { contextId: string; taskPath: string }>,
    ) {
      const { contextId, taskPath } =
        typeof action.payload === "string"
          ? { contextId: action.payload, taskPath: action.payload }
          : action.payload;
      for (const [id, context] of Object.entries(state.comparisonContexts)) {
        if (id !== contextId && context.taskPath === taskPath) delete state.comparisonContexts[id];
      }
      state.comparisonResults = state.comparisonResults.filter(
        (item) => state.comparisonContexts[item.contextId],
      );
      const retained = state.comparisonContexts[contextId];
      delete state.comparisonContexts[contextId];
      state.comparisonContexts[contextId] = retained ?? {
        taskPath,
        active: false,
        review: {
          visibleCount: 100,
          collapsedRoots: [],
          viewport: { listTop: 0, viewerTop: 0, viewerLeft: 0 },
        },
        invalidationRevision: 0,
        dirtyRoots: null,
        refreshTarget: true,
        rootErrors: {},
        contentError: null,
        contentObservation: null,
        selected: null,
        selectionRevision: 0,
        observations: [],
        revision: 0,
        error: null,
        requestId: null,
        contentRequestId: null,
        contentKey: null,
        content: null,
      };
      const opened = state.comparisonContexts[contextId];
      opened.requestId = null;
      opened.targetRequestId = null;
      opened.contentRequestId = null;
      opened.selectionRevision += 1;
      if (retained) opened.invalidationRevision += 1;
      opened.refreshTarget = true;
      opened.dirtyRoots = null;
      opened.active = true;
      for (const id of Object.keys(state.comparisonContexts)) {
        if (Object.keys(state.comparisonContexts).length <= 4) break;
        if (!state.comparisonContexts[id].active) delete state.comparisonContexts[id];
      }
      state.comparisonResults = state.comparisonResults.filter(
        (item) => state.comparisonContexts[item.contextId],
      );
    },
    comparisonClosed(state, action: PayloadAction<string>) {
      const context = state.comparisonContexts[action.payload];
      if (!context) return;
      context.active = false;
      context.requestId = null;
      context.targetRequestId = null;
      context.contentRequestId = null;
      context.selectionRevision += 1;
    },
    comparisonReviewChanged(
      state,
      action: PayloadAction<{
        contextId: string;
        visibleCount?: number;
        collapsedRoots?: string[];
        viewport?: GitComparisonContext["review"]["viewport"];
      }>,
    ) {
      const context = state.comparisonContexts[action.payload.contextId];
      if (!context) return;
      const { contextId: _id, ...review } = action.payload;
      Object.assign(context.review, review);
    },
    comparisonVisibilityChanged(
      state,
      action: PayloadAction<{ contextId: string; active: boolean }>,
    ) {
      const context = state.comparisonContexts[action.payload.contextId];
      if (!context || context.active === action.payload.active) return;
      context.active = action.payload.active;
      if (context.active) {
        context.invalidationRevision += 1;
        context.dirtyRoots = null;
        context.refreshTarget = true;
      }
    },
    comparisonRefreshRequested(state, action: PayloadAction<string>) {
      const context = state.comparisonContexts[action.payload];
      if (!context) return;
      context.invalidationRevision += 1;
      context.dirtyRoots = null;
      context.refreshTarget = true;
    },
    comparisonInvalidated(state, action: PayloadAction<string | null>) {
      for (const context of Object.values(state.comparisonContexts)) {
        if (!context.active) continue;
        if (action.payload === null) {
          context.invalidationRevision += 1;
          context.dirtyRoots = null;
        } else {
          for (const { root } of context.observations) {
            if (action.payload.startsWith(`${root}/`))
              invalidateRoot(context, root, action.payload.slice(root.length + 1));
          }
        }
      }
    },
    comparisonMetadataChanged(state, action: PayloadAction<string>) {
      for (const context of Object.values(state.comparisonContexts)) {
        if (!context.active) continue;
        for (const observation of context.observations) {
          if (
            observation.metadataPaths.some((path) =>
              path.endsWith("/") ? action.payload.startsWith(path) : action.payload === path,
            )
          )
            invalidateRoot(context, observation.root, null);
        }
      }
    },
    comparisonFileSelected(
      state,
      action: PayloadAction<{ contextId: string; selected: GitComparisonSelection }>,
    ) {
      if (state.comparisonContexts[action.payload.contextId])
        selectComparison(state, action.payload.contextId, action.payload.selected);
    },
    comparisonDefaultSelected(
      state,
      action: PayloadAction<{ contextId: string; selected: GitComparisonSelection }>,
    ) {
      if (state.comparisonContexts[action.payload.contextId]?.selected === null)
        selectComparison(state, action.payload.contextId, action.payload.selected);
    },
    comparisonReadStarted(state, action: PayloadAction<{ contextId: string; requestId: string }>) {
      const context = state.comparisonContexts[action.payload.contextId];
      if (!context) return;
      context.requestId = action.payload.requestId;
      context.dirtyRoots = {};
      context.refreshTarget = false;
    },
    comparisonReadFinished(
      state,
      action: PayloadAction<{
        contextId: string;
        requestId: string;
        observations?: GitComparison[];
        readRoots?: string[];
        invalidated?: GitComparisonInvalidation;
        refreshTarget?: boolean;
        localOnly?: boolean;
        targetOnly?: boolean;
        rootErrors?: Record<string, string>;
        error?: string;
      }>,
    ) {
      const context = state.comparisonContexts[action.payload.contextId];
      const { localOnly, targetOnly } = action.payload;
      if (
        !context ||
        (targetOnly ? context.targetRequestId : context.requestId) !== action.payload.requestId
      )
        return;
      if (targetOnly) context.targetRequestId = null;
      else {
        context.requestId = null;
        if (localOnly) context.targetRequestId = action.payload.requestId;
      }
      const readRoots = action.payload.readRoots;
      let fresh: (GitComparison & { retainedBranchObservedAt?: number })[] =
        action.payload.observations ?? [];
      if (localOnly)
        fresh = fresh.map((local) => {
          const previous = context.observations.find(
            (o) => o.root === local.root && o.head === local.head && o.branch === local.branch,
          );
          return previous?.target
            ? {
                ...local,
                target: { ...previous.target, confirmed: false },
                branchEntries: previous.branchEntries,
                branchLimited: previous.branchLimited,
                branchError: previous.branchError,
                retainedBranchObservedAt: previous.retainedBranchObservedAt ?? previous.observedAt,
              }
            : local;
        });
      if (targetOnly) {
        fresh = context.observations
          .filter((o) => readRoots?.includes(o.root))
          .map((local) => {
            const branch = fresh.find((o) => o.root === local.root);
            if (branch && branch.head === local.head && branch.branch === local.branch)
              return {
                ...branch,
                localEntries: local.localEntries,
                localLimited: local.localLimited,
                observedAt: local.observedAt,
                ...(branch.observedAt !== local.observedAt
                  ? { retainedBranchObservedAt: branch.observedAt }
                  : {}),
              };
            if (branch) invalidateRoot(context, local.root, null);
            return {
              ...local,
              branchError:
                action.payload.rootErrors?.[local.root] ??
                "Feature changed during branch validation; refresh",
            };
          });
      }
      if (!targetOnly)
        context.rootErrors = {
          ...Object.fromEntries(
            Object.entries(context.rootErrors).filter(
              ([root]) => readRoots && !readRoots.includes(root),
            ),
          ),
          ...action.payload.rootErrors,
        };
      context.observations = [
        ...fresh.map((observation) => {
          const previous = context.observations.find((item) => item.root === observation.root);
          if (
            observation.branchError &&
            previous?.target &&
            previous.head === observation.head &&
            previous.branch === observation.branch
          ) {
            return {
              ...observation,
              target: { ...previous.target, confirmed: false },
              branchEntries: previous.branchEntries,
              branchLimited: previous.branchLimited,
              retainedBranchObservedAt: previous.retainedBranchObservedAt ?? previous.observedAt,
            };
          }
          return observation;
        }),
        ...context.observations.filter(
          (observation) =>
            !fresh.some((item) => item.root === observation.root) &&
            (context.rootErrors[observation.root] ||
              (readRoots && !readRoots.includes(observation.root))),
        ),
      ].sort((a, b) => a.root.localeCompare(b.root));
      if (!targetOnly || context.selected?.entry.scope === "branch") context.revision += 1;
      context.error =
        Object.entries(context.rootErrors)
          .map(([root, error]) => `${root}: ${error}`)
          .join("; ") ||
        action.payload.error ||
        null;
      if (
        context.selected &&
        !(localOnly && context.selected.entry.scope === "branch") &&
        !(targetOnly && context.selected.entry.scope !== "branch")
      ) {
        const observation = context.observations.find(
          (item) => item.root === context.selected!.root,
        );
        const entries =
          context.selected.entry.scope === "branch"
            ? observation?.branchEntries
            : observation?.localEntries;
        const entry = entries?.find(
          (entry) =>
            comparisonSelectionKey({ root: observation!.root, entry }) ===
            comparisonSelectionKey(context.selected!),
        );
        if (entry && observation) {
          const { selected, contentObservation } = context;
          const invalidated = action.payload.invalidated;
          const paths = invalidated?.[selected.root];
          const rootRead = !readRoots || readRoots.includes(selected.root);
          const localBytesChanged =
            invalidated == null ||
            paths === null ||
            paths?.some((path) => path === entry.path || path === entry.oldPath);
          const dependenciesChanged =
            selected.entry.scope === "branch"
              ? action.payload.refreshTarget ||
                !samePinnedComparison(contentObservation, observation)
              : !contentObservation ||
                contentObservation.head !== observation.head ||
                contentObservation.branch !== observation.branch ||
                selected.entry.status !== entry.status ||
                localBytesChanged;
          if (rootRead && (dependenciesChanged || context.contentError)) context.contentKey = null;
          context.selected.entry = entry;
        } else {
          context.content = null;
          context.contentObservation = null;
          context.contentError =
            "Selected comparison is no longer available. Choose another file or refresh Git.";
          context.contentKey = "unavailable";
        }
      }
    },
    comparisonContentStarted(
      state,
      action: PayloadAction<{ contextId: string; requestId: string }>,
    ) {
      const context = state.comparisonContexts[action.payload.contextId];
      if (context) context.contentRequestId = action.payload.requestId;
    },
    comparisonContentFinished(
      state,
      action: PayloadAction<{
        contextId: string;
        requestId: string;
        selectionKey: string;
        selectionRevision: number;
        observationKey: number;
        content?: GitComparisonContent;
        observation: GitComparison;
        error?: string;
      }>,
    ) {
      const context = state.comparisonContexts[action.payload.contextId];
      if (!context || context.contentRequestId !== action.payload.requestId) return;
      context.contentRequestId = null;
      if (
        context.requestId ||
        context.selectionRevision !== action.payload.selectionRevision ||
        !context.selected ||
        comparisonSelectionKey(context.selected) !== action.payload.selectionKey ||
        context.revision !== action.payload.observationKey
      )
        return;
      context.contentKey = action.payload.selectionKey;
      context.contentError = action.payload.error ?? null;
      if (action.payload.content) {
        context.content = action.payload.content;
        context.contentObservation = action.payload.observation;
        const { content, observation, selectionKey: key, contextId } = action.payload;
        const estimatedBytes =
          1024 +
          4 *
            (contextId.length +
              key.length +
              JSON.stringify(content).length +
              JSON.stringify(observation).length);
        state.comparisonResults = state.comparisonResults.filter(
          (item) => item.contextId !== contextId || item.key !== key,
        );
        if (estimatedBytes <= 1024 * 1024) {
          state.comparisonResults.push({ contextId, key, content, observation, estimatedBytes });
          while (
            state.comparisonResults.length > 8 ||
            state.comparisonResults.reduce((sum, item) => sum + item.estimatedBytes, 0) >
              2 * 1024 * 1024
          )
            state.comparisonResults.shift();
        }
      }
    },
    nativeBackgroundReceived(state, action: PayloadAction<WorkspaceGitBackgroundSnapshot>) {
      const previous = state.nativeBackground;
      const next = action.payload;
      if (previous && (next.generation < previous.generation || next.sequence <= previous.sequence))
        return;
      state.nativeBackground = next;
      if (next.lastAttemptAt !== null)
        state.lastGitSyncAttemptAt = Math.max(state.lastGitSyncAttemptAt ?? 0, next.lastAttemptAt);
    },
    gitDetailsOpened(state, action: PayloadAction<string>) {
      state.detailsObservations[action.payload] = {
        inventory: { statuses: null, phase: "unknown", error: null },
        associationKey: "",
        requestId: null,
      };
    },
    gitDetailsClosed(state, action: PayloadAction<string>) {
      delete state.detailsObservations[action.payload];
    },
    gitDetailsAssociationChanged(
      state,
      action: PayloadAction<{ contextId: string; associationKey: string }>,
    ) {
      const observation = state.detailsObservations[action.payload.contextId];
      if (!observation || observation.associationKey === action.payload.associationKey) return;
      observation.associationKey = action.payload.associationKey;
      observation.requestId = null;
      observation.inventory = { statuses: null, phase: "unknown", error: null };
    },
    gitDetailsReadStarted(
      state,
      action: PayloadAction<{ contextId: string; requestId: string; associationKey: string }>,
    ) {
      const observation = state.detailsObservations[action.payload.contextId];
      if (!observation) return;
      if (observation.associationKey !== action.payload.associationKey)
        observation.inventory.statuses = null;
      observation.associationKey = action.payload.associationKey;
      observation.requestId = action.payload.requestId;
      observation.inventory.phase = "loading";
      observation.inventory.error = null;
    },
    gitDetailsReadFinished(
      state,
      action: PayloadAction<{
        contextId: string;
        requestId: string;
        statuses?: MultiRepoGitStatus;
        error?: string;
      }>,
    ) {
      const observation = state.detailsObservations[action.payload.contextId];
      if (!observation || observation.requestId !== action.payload.requestId) return;
      observation.requestId = null;
      if (action.payload.statuses) {
        observation.inventory = { statuses: action.payload.statuses, phase: "ready", error: null };
      } else {
        observation.inventory.phase = "failed";
        observation.inventory.error = action.payload.error ?? "Git status scan failed";
      }
    },
    gitInventoryLoadStarted(state) {
      state.inventory.phase = "loading";
      state.inventory.error = null;
    },
    allReposGitLoadStarted(state) {
      state.isLoadingAllReposGitStatus = true;
    },

    allReposGitStatusLoaded(state, action: PayloadAction<MultiRepoGitStatus>) {
      state.isLoadingAllReposGitStatus = false;
      receiveInventory(state, action.payload);
      const changes = projectGitChanges(action.payload);
      if (areRepoStatusesEqual(state.allReposGitStatus, changes)) return;
      state.allReposGitStatus = changes;
      selectDiffPath(state, nextSelectedDiffPath(state.selectedDiffPath, changes));
    },

    allReposGitStatusRefreshed(state, action: PayloadAction<MultiRepoGitStatus>) {
      receiveInventory(state, action.payload);
      const changes = projectGitChanges(action.payload);
      if (areRepoStatusesEqual(state.allReposGitStatus, changes)) return;
      state.allReposGitStatus = changes;
    },

    allReposGitStatusLoadFailed(state, action: PayloadAction<string | undefined>) {
      state.isLoadingAllReposGitStatus = false;
      state.inventory.phase = "failed";
      state.inventory.error = action.payload ?? "Git status scan failed";
    },

    gitDiffLoadStarted(state, action: PayloadAction<{ path: string; requestId: string }>) {
      selectDiffPath(state, action.payload.path);
      state.isLoadingDiff = true;
      state.diffRequestId = action.payload.requestId;
    },

    gitDiffLoaded(
      state,
      action: PayloadAction<{
        path: string;
        requestId: string;
        original: string;
        modified: string;
        preview?: GitPreview | null;
        notice: string | null;
      }>,
    ) {
      if (
        state.selectedDiffPath !== action.payload.path ||
        state.diffRequestId !== action.payload.requestId
      )
        return;
      state.isLoadingDiff = false;
      state.diffRequestId = null;
      state.diffOriginalContent = action.payload.original;
      state.diffModifiedContent = action.payload.modified;
      const preview = action.payload.preview ?? null;
      const previous = state.diffPreview;
      if (!(
        previous?.kind === "image" &&
        preview?.kind === "image" &&
        previous.data === preview.data &&
        previous.mime === preview.mime &&
        previous.source === preview.source
      )) {
        state.diffPreview = preview;
      }
      state.diffNotice = action.payload.notice;
    },

    gitDiffLoadFailed(
      state,
      action: PayloadAction<{ path: string; requestId: string; message: string }>,
    ) {
      if (
        state.selectedDiffPath !== action.payload.path ||
        state.diffRequestId !== action.payload.requestId
      )
        return;
      state.isLoadingDiff = false;
      state.diffRequestId = null;
      state.diffNotice = action.payload.message;
    },

    gitDiffPathSelected(state, action: PayloadAction<string | null>) {
      selectDiffPath(state, action.payload);
    },

    gitDiffNoticeSet(state, action: PayloadAction<string | null>) {
      state.diffNotice = action.payload;
    },

    gitSyncPathMarked(state, action: PayloadAction<string>) {
      markGitSyncPaths(state, [action.payload]);
    },

    gitSyncPathsMarked(state, action: PayloadAction<string[]>) {
      markGitSyncPaths(state, action.payload);
    },

    gitSyncStarted(state, action: PayloadAction<{ attemptedAt: number }>) {
      state.isGitSyncRunning = true;
      state.lastGitSyncAttemptAt = action.payload.attemptedAt;
    },

    gitSyncSucceeded(state, action: PayloadAction<{ paths: string[] }>) {
      state.isGitSyncRunning = false;
      const cleared = new Set(action.payload.paths);
      state.pendingGitSyncPaths = state.pendingGitSyncPaths.filter((path) => !cleared.has(path));
      if (
        !state.currentGitSyncDiagnostic ||
        state.currentGitSyncDiagnostic.updatedAt <= (state.lastGitSyncAttemptAt ?? 0)
      )
        state.currentGitSyncDiagnostic = null;
    },

    gitSyncFailed(state) {
      state.isGitSyncRunning = false;
    },

    gitSyncDiagnosticSet(state, action: PayloadAction<GitSyncDiagnostic>) {
      state.currentGitSyncDiagnostic = action.payload;
    },

    gitSyncDiagnosticCleared(state) {
      state.currentGitSyncDiagnostic = null;
    },
  },
  extraReducers: (builder) => {
    const resetWorkspace = (state: GitState, action: PayloadAction<{ root: string }>) => {
      if (state.workspaceRoot === action.payload.root) return;
      state.workspaceRoot = action.payload.root;
      state.nativeBackground = null;
      state.workspaceGeneration += 1;
      state.pendingGitSyncPaths = [];
      state.isGitSyncRunning = false;
      state.lastGitSyncAttemptAt = null;
      state.currentGitSyncDiagnostic = null;
      selectDiffPath(state, null);
      state.inventory = { statuses: null, phase: "unknown", error: null };
      state.detailsObservations = {};
      state.comparisonContexts = {};
      state.comparisonResults = [];
      state.allReposGitStatus = null;
      state.isLoadingAllReposGitStatus = false;
    };
    builder.addCase(workspaceAutoSyncRequested, (state) => {
      state.nativeBackground = null;
      state.pendingGitSyncPaths = [];
      state.lastGitSyncAttemptAt = null;
    });
    builder.addCase(workspaceLoaded, resetWorkspace);
    builder.addCase(summaryRefreshed, resetWorkspace);
  },
});

export const {
  comparisonOpened,
  comparisonClosed,
  comparisonVisibilityChanged,
  comparisonRefreshRequested,
  comparisonInvalidated,
  comparisonMetadataChanged,
  comparisonReviewChanged,
  comparisonFileSelected,
  comparisonDefaultSelected,
  comparisonReadStarted,
  comparisonReadFinished,
  comparisonContentStarted,
  comparisonContentFinished,
  nativeBackgroundReceived,
  gitDetailsOpened,
  gitDetailsClosed,
  gitDetailsAssociationChanged,
  gitDetailsReadStarted,
  gitDetailsReadFinished,
  gitInventoryLoadStarted,
  allReposGitLoadStarted,
  allReposGitStatusLoaded,
  allReposGitStatusRefreshed,
  allReposGitStatusLoadFailed,
  gitDiffLoadStarted,
  gitDiffLoaded,
  gitDiffLoadFailed,
  gitDiffPathSelected,
  gitDiffNoticeSet,
  gitSyncPathsMarked,
  gitSyncStarted,
  gitSyncSucceeded,
  gitSyncFailed,
  gitSyncDiagnosticSet,
  gitSyncDiagnosticCleared,
} = gitSlice.actions;
