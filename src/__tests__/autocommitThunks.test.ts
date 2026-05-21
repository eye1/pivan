import { describe, it, expect, vi, beforeEach } from "vitest";
import { configureStore } from "@reduxjs/toolkit";
import { workspaceSlice, workspaceLoaded } from "../store/slices/workspaceSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { persistAutoCommitPref } from "../store/thunks/autocommitThunks";
import { makeWorkspaceSummary } from "./factories";
import type { RootState } from "../store/store";
import type { UiPrefsState } from "../store/slices/uiPrefsSlice";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockWriteFile, mockCreateFile } = vi.hoisted(() => ({
  mockWriteFile: vi.fn(),
  mockCreateFile: vi.fn(),
}));

vi.mock("../services/workspace", async () => {
  const actual = await vi.importActual("../services/workspace");
  return {
    ...actual,
    writeWorkspaceFile: (...args: unknown[]) => mockWriteFile(...args),
    createWorkspaceFile: (...args: unknown[]) => mockCreateFile(...args),
  };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const WS = makeWorkspaceSummary({ root: "/ws" });

const DEFAULT_UI_PREFS: UiPrefsState = {
  sidebarView: "tasks",
  sidebarWidth: 300,
  terminalHeight: 200,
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
  autoOpenCockpit: true,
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

// ---------------------------------------------------------------------------

describe("autocommitThunks", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("persistAutoCommitPref", () => {
    it("sets auto-commit to true and writes settings file", async () => {
      mockWriteFile.mockResolvedValue(undefined);
      const store = createStore(false);

      await store.dispatch(persistAutoCommitPref(true) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(true);
      expect(state.uiPrefs.workspaceError).toBeNull();
      expect(mockWriteFile).toHaveBeenCalledWith(
        "/ws/.repohub-gui-settings.json",
        expect.stringContaining('"autoCommitEnabled": true'),
      );
    });

    it("sets auto-commit to false and writes settings file", async () => {
      mockWriteFile.mockResolvedValue(undefined);
      const store = createStore(true);

      await store.dispatch(persistAutoCommitPref(false) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(false);
      expect(mockWriteFile).toHaveBeenCalled();
    });

    it("reverts to previous value and sets error on write failure", async () => {
      mockWriteFile.mockRejectedValue(new Error("disk full"));
      mockCreateFile.mockRejectedValue(new Error("cannot create"));
      const store = createStore(false);

      await store.dispatch(persistAutoCommitPref(true) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(false);
      expect(state.uiPrefs.workspaceError).toBeTruthy();
      expect(state.uiPrefs.workspaceError).toContain("cannot create");
    });

    it("falls back to createWorkspaceFile when write fails", async () => {
      mockWriteFile.mockRejectedValue(new Error("ENOENT"));
      mockCreateFile.mockResolvedValue(undefined);
      const store = createStore(false);

      await store.dispatch(persistAutoCommitPref(true) as unknown as never);

      const state = store.getState() as RootState;
      expect(state.uiPrefs.autoCommitEnabled).toBe(true);
      expect(state.uiPrefs.workspaceError).toBeNull();
      expect(mockCreateFile).toHaveBeenCalledWith(
        "/ws",
        ".repohub-gui-settings.json",
        expect.stringContaining('"autoCommitEnabled": true'),
      );
    });

    it("no-ops when workspace root is missing", async () => {
      const store = configureStore({
        reducer: {
          workspace: workspaceSlice.reducer,
          uiPrefs: uiPrefsSlice.reducer,
        },
      });

      await store.dispatch(persistAutoCommitPref(true) as unknown as never);

      expect(mockWriteFile).not.toHaveBeenCalled();
      expect(mockCreateFile).not.toHaveBeenCalled();
    });
  });
});
