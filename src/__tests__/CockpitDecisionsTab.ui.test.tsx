import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { act, screen } from "@testing-library/react";
import { startFileWatcherListener } from "../app/events/fileWatcher";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { cockpitRailPanelSet } from "../store/slices/uiPrefsSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { cockpitTabLabels } from "./factories/cockpitTabLabels";
import { renderWithProviders } from "./test-utils";

const { handlers } = vi.hoisted(() => ({
  handlers: new Map<string, (event: { payload: { path: string; kind: string } }) => void>(),
}));
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name, callback) => {
    handlers.set(name, callback);
    return () => {
      handlers.delete(name);
    };
  }),
}));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

const task = makeTaskSummary({ path: "/ws/epics/E0007-pivan/T0001-a" });
const logPath = "/ws/epics/E0007-repohub-gui/decisions.md";
const entry = (text: string) => `### 2026-12-11 09:30 — Checkpoint\n\n- ${text}\n`;
const header = "← [epic](epic.md)\n\n# Decisions — E0007\n\n";

let stop: (() => void) | undefined;
let files: Map<string, string>;

function tab(cockpitSessionId: number, displayRole: string, groupId: string | null) {
  return {
    sessionId: `rpc-${cockpitSessionId}`,
    cockpitSessionId,
    label: `Session ${cockpitSessionId}`,
    status: "connected",
    isActive: false,
    displayRole,
    groupId,
  } as never;
}

function setup() {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    workspace: { ...defaults.workspace, summary: makePivanWorkspaceWithTasks([task]) },
    harness: { ...defaults.harness, liveCockpitSessionId: 1, piRpcSessionIds: [1, 2, 3] },
  });
  shell.value.tabs = [tab(1, "epic", "E0007"), tab(2, "other", null), tab(3, "task", "E0007")];
  store.dispatch(taskRemembered({ sessionId: 3, taskPath: task.path }));
  return store;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
  vi.stubEnv("VITE_PIVAN_DISABLE_STALE_DEV_PROCESS_CLEANUP", "1");
  handlers.clear();
  shell.reset();
  files = new Map();
  vi.mocked(invoke)
    .mockReset()
    .mockImplementation(async (command, args) => {
      if (command === "read_workspace_file") {
        const path = (args as { path: string }).path;
        if (!files.has(path)) throw new Error("missing");
        return files.get(path);
      }
      if (command === "request_ci_monitor_run") return undefined;
      throw new Error(`Unexpected native command: ${command}`);
    });
});
afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

it("shows an empty Decisions tab, then refreshes it when the decision log is appended", async () => {
  const store = setup();
  store.dispatch(cockpitRailPanelSet("decisions"));
  renderWithProviders(<TaskCockpitPane />, { store });
  stop = await startFileWatcherListener(store.dispatch, store.getState);
  await act(async () => {
    await vi.advanceTimersByTimeAsync(50);
  });

  expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Decisions", "Debug"]);
  expect(document.querySelector(".task-cockpit-entry-preview")).toBeNull();
  expect(screen.getByText("No decisions yet")).toBeTruthy();

  await act(async () => {
    files.set(logPath, header + entry("Handed the package to Sam."));
    handlers.get("file-changed")!({ payload: { path: logPath, kind: "modified" } });
    await vi.advanceTimersByTimeAsync(600);
  });
  expect(screen.getByText(/Handed the package to Sam/)).toBeTruthy();
  expect(screen.queryByText("Overview")).toBeNull();
  expect(store.getState().harness.liveCockpitSessionId).toBe(1);
  expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("decisions");

  await act(async () => {
    files.delete(logPath);
    handlers.get("file-changed")!({ payload: { path: logPath, kind: "deleted" } });
    await vi.advanceTimersByTimeAsync(600);
  });
  expect(document.querySelector(".task-cockpit-entry-preview")).toBeNull();
});

it("reads an existing decision log when the epic assistant becomes live", async () => {
  files.set(logPath, header + entry("Moved the repository."));
  const store = setup();
  store.dispatch(userLiveSessionChanged(2));
  store.dispatch(cockpitRailPanelSet("decisions"));
  renderWithProviders(<TaskCockpitPane />, { store });
  expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Debug"]);

  await act(async () => {
    store.dispatch(userLiveSessionChanged(1));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(cockpitTabLabels()).toContain("Decisions");
  expect(screen.getByText(/Moved the repository/)).toBeTruthy();
});

it("keeps plain and task sessions on their existing tabs", async () => {
  const store = setup();
  renderWithProviders(<TaskCockpitPane />, { store });
  await act(async () => {
    store.dispatch(userLiveSessionChanged(2));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(cockpitTabLabels()).toEqual(["Session", "Indicators", "Debug"]);
  expect(store.getState().sessions.byId[2]?.cockpitTracePath ?? null).toBeNull();

  await act(async () => {
    store.dispatch(userLiveSessionChanged(3));
    await vi.advanceTimersByTimeAsync(50);
  });
  expect(cockpitTabLabels()).toEqual(
    expect.arrayContaining(["Session", "Indicators", "Plan", "Checklist", "Details", "Trace"]),
  );
  expect(store.getState().sessions.byId[3]?.cockpitTracePath).not.toBe(logPath);
});
