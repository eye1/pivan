import { createAsyncThunk } from "@reduxjs/toolkit";
import type { AppDispatch, RootState } from "../store";
import type { CleanupPolicy } from "../../shared/taskCleanup";
import { getCleanupPreferences, saveCleanupPreferences } from "../../services/taskRetention";
import { cleanupRequested, cleanupReceived, cleanupFailed } from "../slices/uiPrefsSlice";

type CleanupQueue = { pending: CleanupPolicy | null; running: boolean };
const queues = new WeakMap<() => RootState, CleanupQueue>();

function queueFor(getState: () => RootState): CleanupQueue {
  let queue = queues.get(getState);
  if (!queue) {
    queue = { pending: null, running: false };
    queues.set(getState, queue);
  }
  return queue;
}

/** Cancel only an unsent snapshot when a newer draft supersedes it. */
export const cancelQueuedCleanupPreferences =
  () => (_dispatch: AppDispatch, getState: () => RootState) => {
    queueFor(getState).pending = null;
  };

/** A store-scoped queue survives dialog dismissal and serializes native revisions. */
export const queueCleanupPreferences =
  (policy: CleanupPolicy) => async (dispatch: AppDispatch, getState: () => RootState) => {
    const queue = queueFor(getState);
    queue.pending = policy;
    if (queue.running) return;
    queue.running = true;
    try {
      while (queue.pending) {
        const next = queue.pending;
        queue.pending = null;
        const current = getState().uiPrefs.cleanup;
        if (current.error || !current.value) break;
        if (
          Object.keys(next).every(
            (key) =>
              next[key as keyof CleanupPolicy] ===
              current.value!.policy[key as keyof CleanupPolicy],
          )
        )
          continue;
        await dispatch(applyCleanupPreferences(next));
        if (getState().uiPrefs.cleanup.error) {
          queue.pending = null;
          break;
        }
      }
    } finally {
      queue.running = false;
    }
  };

/** One native acknowledgment projection; no localStorage, timer or retention command. */
export const applyCleanupPreferences = createAsyncThunk<void, CleanupPolicy | undefined>(
  "uiPrefs/applyCleanupPreferences",
  async (policy, { dispatch, getState, requestId }) => {
    const previous = (getState() as RootState).uiPrefs.cleanup.value;
    dispatch(cleanupRequested({ requestId, saving: policy !== undefined }));
    try {
      if (policy !== undefined && previous === null)
        throw new Error("Reload cleanup settings before saving.");
      const value =
        policy === undefined
          ? await getCleanupPreferences()
          : await saveCleanupPreferences(policy, previous!.revision);
      dispatch(cleanupReceived({ requestId, value }));
    } catch (error) {
      dispatch(cleanupFailed({ requestId, error: String(error) }));
    }
  },
  {
    // A dialog reopen/read cannot retire a pending write acknowledgment. Reads may
    // supersede older reads; request identities reject their late results.
    condition: (policy, { getState }) => {
      const current = (getState() as RootState).uiPrefs.cleanup;
      return (
        !(current.applying && current.operation === "save") &&
        (policy === undefined || !current.applying)
      );
    },
  },
);
