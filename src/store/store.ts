import { configureStore, createListenerMiddleware } from "@reduxjs/toolkit";
import { harnessSlice } from "./slices/harnessSlice";
import { sessionsSlice } from "./slices/sessionsSlice";
import { selectionSlice } from "./slices/selectionSlice";
import { tabsSlice } from "./slices/tabsSlice";
import { gitSlice } from "./slices/gitSlice";
import { workspaceSlice } from "./slices/workspaceSlice";
import { uiPrefsSlice } from "./slices/uiPrefsSlice";
import { actionLogMiddleware } from "./middleware/actionLog";

/** Shared listener middleware instance — slices register typed listeners against it. */
export const listenerMiddleware = createListenerMiddleware();

/**
 * Create the Redux store.
 *
 * Middleware chain:
 * 1. RTK default middleware (thunk, immutability check, serializability check)
 * 2. listenerMiddleware — for Tauri event subscriptions and cross-slice reactions
 * 3. actionLogMiddleware — DEV ONLY, gated at registration time (Phase 2)
 * 4. localStorageMiddleware — persists uiPrefs/* to localStorage (Phase 8)
 */
export const store = configureStore({
  reducer: {
    harness: harnessSlice.reducer,
    sessions: sessionsSlice.reducer,
    selection: selectionSlice.reducer,
    tabs: tabsSlice.reducer,
    git: gitSlice.reducer,
    workspace: workspaceSlice.reducer,
    uiPrefs: uiPrefsSlice.reducer,
  },
  middleware: (getDefaultMiddleware) => {
    const chain = getDefaultMiddleware().concat(listenerMiddleware.middleware);
    // Phase 2: actionLogMiddleware registered only in dev mode.
    if (import.meta.env.DEV) {
      const override = globalThis.localStorage?.getItem("repohub-gui.state-log");
      if (override !== "force-off") {
        chain.push(actionLogMiddleware);
      }
    }
    return chain;
  },
});

export type AppDispatch = typeof store.dispatch;
export type RootState = ReturnType<typeof store.getState>;
