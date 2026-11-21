import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import { createComparisonContextSelector } from "../state/gitSelectors";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  gitDetailsOpened,
  gitDetailsClosed,
  gitDetailsAssociationChanged,
} from "../state/gitSlice";
import {
  loadAllGitStatus,
  readDetailsGitInventory,
  readTaskComparisons,
  readTaskComparisonContent,
} from "../state/gitThunks";
import {
  comparisonOpened,
  comparisonClosed,
  comparisonReviewChanged,
  comparisonFileSelected,
  comparisonDefaultSelected,
  comparisonRefreshRequested,
  comparisonVisibilityChanged,
} from "../state/gitSlice";
import type { GitComparisonSelection } from "../../../shared/git";

/** Git owns async facts and selection; the hook only owns mounted read lifetime. */
export function useTaskComparisons(
  taskPath: string,
  roots: { root: string; base: string; feature?: string }[],
  active = true,
  contentActive = active,
) {
  const dispatch = useAppDispatch();
  const generation = useAppSelector((state) => state.git.workspaceGeneration);
  const workspaceRoot = useAppSelector((state) => state.git.workspaceRoot);
  const association = JSON.stringify(
    roots
      .map(({ root, base, feature }) => ({ root, base, feature }))
      .sort((a, b) => a.root.localeCompare(b.root)),
  );
  const contextId = JSON.stringify([generation, workspaceRoot, taskPath, association]);
  const selectContext = useMemo(() => createComparisonContextSelector(), []);
  const context = useAppSelector((state) => selectContext(state, contextId));
  const requestedEpoch = useRef<{ contextId: string; epoch: number } | null>(null);
  const queuedAt = useRef<{ contextId: string; at: number } | null>(null);
  useEffect(() => {
    if (!taskPath) return;
    dispatch(comparisonOpened({ contextId, taskPath }));
    return () => {
      dispatch(comparisonClosed(contextId));
    };
  }, [dispatch, contextId, taskPath]);
  useEffect(() => {
    if (taskPath) dispatch(comparisonVisibilityChanged({ contextId, active }));
  }, [dispatch, contextId, active, taskPath]);
  const previousContentVisibility = useRef({ contextId, contentActive });
  useEffect(() => {
    const previous = previousContentVisibility.current;
    if (taskPath && previous.contextId === contextId && !previous.contentActive && contentActive) {
      dispatch(comparisonRefreshRequested(contextId));
    }
    previousContentVisibility.current = { contextId, contentActive };
  }, [dispatch, contextId, taskPath, contentActive]);
  useEffect(() => {
    // Let accepted metadata's selected read settle before the next metadata
    // pass, otherwise sustained hints can starve content admission indefinitely.
    if (
      !active ||
      !context ||
      context.requestId ||
      context.targetRequestId ||
      context.contentRequestId
    )
      return;
    const epoch = context.invalidationRevision;
    const previous = requestedEpoch.current;
    if (previous?.contextId === contextId && previous.epoch === epoch) return;
    // Coalesce bursts, preserving the newest invalidation while IO is in flight.
    if (queuedAt.current?.contextId !== contextId) queuedAt.current = { contextId, at: Date.now() };
    const delay = Math.max(0, Math.min(50, 250 - (Date.now() - queuedAt.current.at)));
    const timer = window.setTimeout(() => {
      queuedAt.current = null;
      requestedEpoch.current = { contextId, epoch };
      void dispatch(
        readTaskComparisons({
          contextId,
          roots: JSON.parse(association),
          refreshTarget: context.refreshTarget,
        }),
      );
    }, delay);
    return () => window.clearTimeout(timer);
  }, [dispatch, contextId, association, context, active]);
  const refresh = useCallback(() => {
    dispatch(comparisonRefreshRequested(contextId));
  }, [dispatch, contextId]);
  useEffect(() => {
    if (
      active &&
      contentActive &&
      context?.selected &&
      !context.rootErrors[context.selected.root] &&
      !(
        context.selected.entry.scope === "branch" &&
        (context.targetRequestId ||
          context.observations.find((o) => o.root === context.selected!.root)?.branchError)
      ) &&
      !context.requestId &&
      !context.contentRequestId &&
      !context.contentKey
    ) {
      void dispatch(readTaskComparisonContent(contextId));
    }
  }, [dispatch, contextId, context, active, contentActive]);
  return {
    contextId,
    context,
    refresh,
    changeReview: (review: Omit<Parameters<typeof comparisonReviewChanged>[0], "contextId">) =>
      dispatch(comparisonReviewChanged({ contextId, ...review })),
    saveViewport: useCallback(
      (viewport: { listTop: number; viewerTop: number; viewerLeft: number }) => {
        dispatch(comparisonReviewChanged({ contextId, viewport }));
      },
      [dispatch, contextId],
    ),
    select: (selected: GitComparisonSelection) =>
      dispatch(comparisonFileSelected({ contextId, selected })),
    /** Initial default only: the reducer ignores it once any selection exists. */
    selectDefault: useCallback(
      (selected: GitComparisonSelection) =>
        dispatch(comparisonDefaultSelected({ contextId, selected })),
      [dispatch, contextId],
    ),
  };
}
import type { GitStatusInventory } from "../domain/gitInventory";

const unknownInventory: GitStatusInventory = { statuses: null, phase: "unknown", error: null };

/** A mounted Details observation is independent of live inventory publications. */
export function useTaskGitInventory(taskPath: string, associationKey: string) {
  const dispatch = useAppDispatch();
  const instanceId = useId();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  const generation = useAppSelector((state) => state.git.workspaceGeneration);
  const contextId = JSON.stringify([instanceId, generation, workspaceRoot, taskPath]);
  const observation = useAppSelector((state) => state.git.detailsObservations[contextId]);
  const resourceInventory = useAppSelector((state) => state.git.inventory);
  // Latest input for opening only; association updates invalidate projection but
  // never trigger acquisition. This ref is not a copy of async domain facts.
  const openingAssociation = useRef(associationKey);
  useEffect(() => {
    openingAssociation.current = associationKey;
  }, [associationKey]);

  useEffect(() => {
    if (!workspaceRoot) return;
    dispatch(gitDetailsOpened(contextId));
    // React development effect replay may close this opening immediately. Admit
    // the initial IO only after that synchronous lifecycle settles, without a timer.
    let active = true;
    queueMicrotask(() => {
      if (active)
        void dispatch(
          readDetailsGitInventory({ contextId, associationKey: openingAssociation.current }),
        );
    });
    return () => {
      active = false;
      dispatch(gitDetailsClosed(contextId));
    };
  }, [dispatch, contextId, workspaceRoot]);

  useEffect(() => {
    dispatch(gitDetailsAssociationChanged({ contextId, associationKey }));
  }, [dispatch, contextId, associationKey]);

  const refresh = useCallback(() => {
    if (workspaceRoot) void dispatch(readDetailsGitInventory({ contextId, associationKey }));
  }, [dispatch, workspaceRoot, contextId, associationKey]);
  const refreshResources = useCallback(() => {
    if (workspaceRoot) void dispatch(loadAllGitStatus({ background: true }));
  }, [dispatch, workspaceRoot]);
  const inventory =
    observation?.associationKey === associationKey ? observation.inventory : unknownInventory;
  return {
    inventory,
    refresh,
    refreshing: Boolean(observation?.requestId),
    resourceInventory,
    refreshResources,
  };
}
