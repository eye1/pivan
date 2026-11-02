import { useCallback, useEffect, useId, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  gitDetailsOpened,
  gitDetailsClosed,
  gitDetailsAssociationChanged,
} from "../state/gitSlice";
import { loadAllGitStatus, readDetailsGitInventory } from "../state/gitThunks";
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
