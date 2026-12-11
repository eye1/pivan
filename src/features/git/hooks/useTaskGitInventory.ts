import { useCallback, useEffect, useId, useMemo, useRef } from "react";
import { createComparisonContextSelector } from "../state/gitSelectors";
import { useAppDispatch, useAppSelector, useAppStore } from "../../../store/hooks";
import { observeComparisonAcquisition } from "../state/comparisonAcquisition";
import {
  gitDetailsOpened,
  gitDetailsClosed,
  gitDetailsAssociationChanged,
} from "../state/gitSlice";
import {
  loadAllGitStatus,
  readDetailsGitInventory,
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

export function useTaskComparisons(
  taskPath: string,
  roots: { root: string; base: string; feature?: string }[],
  active = true,
  contentActive = active,
) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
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
  useEffect(() => {
    if (!taskPath) return;
    dispatch(comparisonOpened({ contextId, taskPath }));
    const stop = observeComparisonAcquisition(store, contextId, JSON.parse(association));
    return () => {
      dispatch(comparisonClosed(contextId));
      stop();
    };
  }, [dispatch, store, contextId, taskPath, association]);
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
    selectDefault: useCallback(
      (selected: GitComparisonSelection) =>
        dispatch(comparisonDefaultSelected({ contextId, selected })),
      [dispatch, contextId],
    ),
  };
}
import type { GitStatusInventory } from "../domain/gitInventory";

const unknownInventory: GitStatusInventory = { statuses: null, phase: "unknown", error: null };

export function useTaskGitInventory(taskPath: string, associationKey: string) {
  const dispatch = useAppDispatch();
  const instanceId = useId();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  const generation = useAppSelector((state) => state.git.workspaceGeneration);
  const contextId = JSON.stringify([instanceId, generation, workspaceRoot, taskPath]);
  const observation = useAppSelector((state) => state.git.detailsObservations[contextId]);
  const resourceInventory = useAppSelector((state) => state.git.inventory);
  const openingAssociation = useRef(associationKey);
  useEffect(() => {
    openingAssociation.current = associationKey;
  }, [associationKey]);

  useEffect(() => {
    if (!workspaceRoot) return;
    dispatch(gitDetailsOpened(contextId));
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
