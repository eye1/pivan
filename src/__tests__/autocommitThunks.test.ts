import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { persistAutoCommitPref } from "../store/thunks/autocommitThunks";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";
import type { UiPrefsState } from "../store/slices/uiPrefsSlice";

const WS = makeWorkspaceSummary({ root: "/ws" });

const DEFAULT_UI_PREFS: UiPrefsState = {
  sidebarView: "tasks",
  sidebarWidth: 300,
  piPanelHeight: 200,
  hideDone: false,
  isCockpitRailExpanded: false,
  activeCockpitRailPanel: "checklist",
  sidebarHidden: false,
  cockpitRailWidth: 350,
  cockpitVisible: false,
  autoCommitEnabled: false,
  workspaceError: null,
  notifications: [],
  recentsPickerVisible: false,
  aiMessagesPickerVisible: false,
  aiMessagesPickerIncludeThinking: false,
};

function createStore(autoCommitEnabled = false) {
  const store = configureStore({
    reducer: {
      workspace: workspaceSlice.reducer,
      uiPrefs: uiPrefsSlice.reducer,
    },
    preloadedState: {
      uiPrefs: { ...DEFAULT_UI_PREFS, autoCommitEnabled },
    },
  });
  store.dispatch(workspaceLoaded(WS));
  return store;
}

describe("autocommitThunks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  describe("persistAutoCommitPref", () => {
    it("sets auto-commit to true using GUI-owned localStorage persistence", async () => {
      const store = createStore(false);

      await store.dispatch(persistAutoCommitPref(true) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(true);
      expect(state.uiPrefs.workspaceError).toBeNull();
      expect(localStorage.getItem("repohub-gui.auto-commit-enabled")).toBe("true");
    });

    it("sets auto-commit to false using GUI-owned localStorage persistence", async () => {
      const store = createStore(true);

      await store.dispatch(persistAutoCommitPref(false) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(false);
      expect(state.uiPrefs.workspaceError).toBeNull();
      expect(localStorage.getItem("repohub-gui.auto-commit-enabled")).toBe("false");
    });

    it("does not require a workspace root or settings file", async () => {
      const store = configureStore({
        reducer: {
          workspace: workspaceSlice.reducer,
          uiPrefs: uiPrefsSlice.reducer,
        },
      });

      await store.dispatch(persistAutoCommitPref(true) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(true);
      expect(localStorage.getItem("repohub-gui.auto-commit-enabled")).toBe("true");
    });
  });
});
