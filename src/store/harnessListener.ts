import { listen } from "@tauri-apps/api/event";
import type { HarnessGuiEvent } from "../types";
import { planHarnessEvent } from "../harness/planner";
import { processHarnessEvent } from "./thunks/harnessThunks";
import type { AppDispatch, RootState } from "./store";

// ---------------------------------------------------------------------------
// harnessListener — Tauri event subscription set up once at store init.
//
// Subscribes to the `harness-activity` Tauri event, plans each event via
// the pure `planHarnessEvent` function, and dispatches the `processHarnessEvent`
// thunk to handle all side effects (workspace refresh, cockpit navigation,
// file refresh, task selection sync).
//
// This replaces the per-mount useEffect subscription previously in
// `useTerminalHarness.ts`.
// ---------------------------------------------------------------------------

let unlistenFn: (() => void) | null = null;
let startPromise: Promise<() => void> | null = null;

/**
 * Start the Tauri harness-activity event listener.
 * Must be called once after store creation.
 * Handles concurrent calls (React StrictMode) by serializing registration.
 * Returns the unlisten function for cleanup.
 */
export async function startHarnessListener(
  dispatch: AppDispatch,
  getState: () => RootState,
): Promise<() => void> {
  // Serialize: if a start is already in progress, chain after it
  if (startPromise) {
    await startPromise;
  }

  startPromise = (async () => {
    // Stop any previous listener (HMR / StrictMode safety)
    if (unlistenFn) {
      unlistenFn();
      unlistenFn = null;
    }

    const unlisten = await listen<HarnessGuiEvent>("harness-activity", (event) => {
      const state = getState();
      const liveSid = state.harness.liveTerminalSessionId;
      const plan = planHarnessEvent(event.payload, liveSid);
      dispatch(processHarnessEvent({ event: event.payload, plan }));
    });

    unlistenFn = unlisten;
    return unlisten;
  })();

  return startPromise;
}

/** Stop the listener. Called on HMR teardown or app shutdown. */
export function stopHarnessListener(): void {
  if (unlistenFn) {
    unlistenFn();
    unlistenFn = null;
  }
}
