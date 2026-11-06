import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { expect, it, vi } from "vitest";
import App from "../App";
import { store } from "../store/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { memorySnapshot } from "./factories/memorySnapshot";
import { refreshWorkspaceSummary } from "../features/workspace";
import { openFile } from "../features/editor/commands";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
} from "../features/session-interaction/state/piRpcSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeTaskSummary, makeEpicSummary, makeKanbanMetadata } from "./factories/index";
import { agentDiffTabOpened, gitDiffTabOpened } from "../features/editor/state/tabsSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import { installResizeObserverMock } from "./test-utils";
import { notificationPush } from "../store/slices/uiPrefsSlice";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import { readFrontendSchedulerObservations } from "../lib/schedulerObservations";

// Only the native/environment boundary is replaced. App, feature UI/workflows,
// registered reducers, selectors, providers and portals are production modules.
const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
  drag: vi.fn(async () => undefined),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async (name: string, callback: (event: { payload: unknown }) => void) => {
    const listeners = native.listeners.get(name) ?? new Set();
    listeners.add(callback);
    native.listeners.set(name, listeners);
    return () => listeners.delete(callback);
  }),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({ startDragging: native.drag }),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null) }));

it("connects the actual shell, settings and lifecycle without replacing feature modules", async () => {
  installResizeObserverMock();
  const task = makeTaskSummary({
    slug: "composition-task",
    statusText: "🟡 Not started",
    progressPercent: 0,
    kanban: makeKanbanMetadata({
      modeType: "Dispatcher-managed",
      autonomyLevel: "A3",
      currentLane: "Intake",
      substate: "Ready",
    }),
  });
  const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] });
  let autoSyncEnabled = false;
  const unexpected = new Set<string>();
  native.invoke.mockImplementation(async (command: string, args?: unknown) => {
    switch (command) {
      case "set_file_watcher_interests":
        expect(args).toEqual({
          workspaceRoot: workspace.root,
          interests: { gitLive: expect.any(Boolean), liveWorkspaceFiles: [] },
        });
        return undefined;
      case "scan_current_workspace":
        return workspace;
      case "get_workspace_git_background":
        expect(args).toBeUndefined();
        return {
          workspaceRoot: workspace.root,
          generation: 1,
          revision: 0,
          sequence: 1,
          enabled: false,
          running: false,
          lastAttemptAt: null,
          refreshOpportunity: 0,
          outcome: null,
        };
      case "get_artifact_backup":
        expect(args).toEqual({ workspaceRoot: workspace.root });
        return {
          workspaceRoot: workspace.root,
          generation: 1,
          sequence: 1,
          preference: {
            workspaceRoot: workspace.root,
            revision: 0,
            configuration: { enabled: false, remote: "", folder: "" },
            lastSuccessAt: null,
          },
          error: null,
          running: null,
          queued: null,
          earliestStartAt: null,
          outcome: null,
        };
      case "list_artifact_backup_remotes":
        expect(args).toEqual({ workspaceRoot: workspace.root });
        return [];
      case "get_task_cleanup_preferences":
        expect(args).toBeUndefined();
        return {
          revision: 0,
          policy: {
            worktreeSeconds: 21600,
            disposableScratchSeconds: 21600,
            evidenceScratchSeconds: 604800,
            originBranchSeconds: 604800,
          },
        };
      case "get_workspace_auto_sync":
        return { workspaceRoot: workspace.root, enabled: autoSyncEnabled, revision: 0 };
      case "get_scheduler_observations":
        return [];
      case "read_workspace_file":
        return "# Composition document\n\nProtected fixture content.";
      case "read_git_head_file":
        return "old git";
      case "read_git_working_tree_file":
        return "new git";
      case "pi_rpc_get_available_models_snapshot":
        return { models: [] };
      case "pi_rpc_get_settings_snapshot":
        return { settings: {} };
      case "pi_rpc_send_raw":
        return undefined;
      case "get_tool_boundary_guard_enabled":
        return true;
      case "pi_rpc_task_created_snapshot":
        return { status: "unsupported", receipts: [] };
      case "source_browser":
        expect(args).toEqual({ request: { operation: "catalog" } });
        return [];
      case "read_workspace_directory":
      case "task_successor_operation":
      case "task_start_pending":
      case "task_create_session_pending":
      case "list_all_git_changes":
        return [];
      case "get_storage_usage":
        expect(args).toBeUndefined();
        return null;
      case "get_memory_snapshot":
        return memorySnapshot();
      case "get_pivan_worktree_root_info":
        return { root: "/fixture/worktrees" };
      case "cleanup_stale_dev_processes":
        return {
          disabled: true,
          stoppedGroupCount: 0,
          skippedGroupCount: 0,
          reclaimedRssKb: 0,
          errors: [],
          summary: "fixture",
        };
      case "append_state_log_line":
      case "start_task_retention_scheduler":
      case "stop_task_retention_scheduler":
      case "start_ci_monitor_scheduler":
      case "stop_ci_monitor_scheduler":
      case "start_remote_ci_monitor_scheduler":
      case "stop_remote_ci_monitor_scheduler":
        return undefined;
      default:
        unexpected.add(command);
        throw new Error(`Unconfigured native boundary: ${command}`);
    }
  });
  store.dispatch(workspaceLoaded(workspace));
  const selection = store.getState().selection;
  const mounted = render(
    <Provider store={store}>
      <App />
    </Provider>,
  );
  await screen.findByRole("button", { name: "App Settings" });
  await act(async () => {
    await store.dispatch(openFile({ path: "/ws/composition.md", source: "project" })).unwrap();
  });
  expect(store.getState().tabs).toMatchObject({ activeTabId: "project:/ws/composition.md" });
  await act(async () => {
    store.dispatch(sessionConnecting("fixture-session"));
    store.dispatch(sessionConnected("fixture-session"));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 77,
        rpcSessionId: "fixture-session",
        label: "Fixture session",
      }),
    );
  });
  fireEvent.click(screen.getByRole("button", { name: /AI Sessions/ }));
  fireEvent.click(await screen.findByText("Fixture session"));
  const input = await screen.findByPlaceholderText("Type a message for pi...");
  fireEvent.change(input, { target: { value: "unsent session draft" } });
  fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
  expect(store.getState().harness.piRpcSessionIds).toEqual([77]);
  fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
  expect(await screen.findByPlaceholderText("Type a message for pi...")).toHaveValue(
    "unsent session draft",
  );
  // Backup status is connected while Settings is absent and stays warm across body navigation.
  expect(native.listeners.get("artifact-backup")?.size).toBe(1);
  const backup = store.getState().uiPrefs.artifactBackup.snapshot!;
  await act(async () => {
    for (const listener of native.listeners.get("artifact-backup") ?? [])
      listener({
        payload: { ...backup, sequence: 2, error: "[fixture] Configuration unavailable" },
      });
  });
  expect(
    screen.getByRole("status", { name: "Artifact Drive backup unavailable" }),
  ).toBeInTheDocument();
  // Both extracted seams remain real, with the existing provider/draft alive.
  fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
  const filters = screen.getByRole("button", { name: "Filters" });
  expect(filters).toHaveAttribute("aria-expanded", "false");
  fireEvent.click(filters);
  expect(filters).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(screen.getByRole("button", { name: "Velocity" }));
  expect(screen.getByRole("dialog", { name: /velocity/i })).toBeInTheDocument();
  fireEvent.keyDown(window, { key: "6", metaKey: true });
  expect(screen.queryByRole("dialog", { name: /velocity/i })).not.toBeInTheDocument();
  const card = screen.getByText("composition-task").closest("article")!;
  const beforeCancel = store.getState();
  fireEvent.click(within(card).getByRole("button", { name: "Start task" }));
  const startDialog = await screen.findByRole("form", { name: "Kanban start task confirmation" });
  fireEvent.click(within(startDialog).getByRole("button", { name: "Cancel" }));
  expect(store.getState()).toBe(beforeCancel);
  expect(native.invoke.mock.calls.some(([name]) => name === "pi_rpc_start_session")).toBe(false);
  fireEvent.click(within(card).getByText("Details"));
  act(() => store.dispatch(workspaceLoaded({ ...workspace, epics: [] })));
  expect(screen.queryByLabelText("Kanban task detail")).not.toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Start task" })).not.toBeInTheDocument();
  expect(store.getState().selection).toEqual(selection);
  act(() => store.dispatch(workspaceLoaded(workspace)));
  fireEvent.click(
    within(screen.getByText("composition-task").closest("article")!).getByText("Details"),
  );
  fireEvent.click(within(screen.getByLabelText("Kanban task detail")).getByText("Checklist"));
  await waitFor(() =>
    expect(store.getState().tabs.activeTabId).toBe(`task-artifact:${task.path}/checklist.md`),
  );
  expect(screen.queryByRole("button", { name: "Filters" })).not.toBeInTheDocument();
  expect(store.getState().selection).toEqual(selection);

  await act(async () => {
    store.dispatch(
      agentDiffTabOpened({
        path: "/ws/edits.ts",
        edits: Array.from({ length: 7 }, (_, index) => ({
          ts: index + 1,
          before: `version ${index}`,
          after: `version ${index + 1}`,
          source: "pi-rpc" as const,
        })),
      }),
    );
  });
  expect(screen.getByTestId("agent-read-only-diff-viewer")).toHaveTextContent("version 7");
  fireEvent.click(screen.getByRole("button", { name: /older/ }));
  fireEvent.click(screen.getByRole("button", { name: /^edit 1 ·/ }));
  expect(store.getState().tabs.byId["agent-diff:/ws/edits.ts"]).toMatchObject({
    agentDiffSelectedIndex: 0,
    agentDiffWindowStart: 0,
  });
  expect(screen.getByTestId("agent-read-only-diff-viewer")).toHaveTextContent("version 1");
  fireEvent.click(screen.getByRole("button", { name: /newer/ }));
  fireEvent.click(screen.getByRole("button", { name: "All edits" }));
  expect(store.getState().tabs.byId["agent-diff:/ws/edits.ts"]).toMatchObject({
    agentDiffSelectedIndex: "total",
    agentDiffWindowStart: 2,
  });
  await act(async () => {
    store.dispatch(gitDiffTabOpened({ path: "/ws/diff.ts" }));
  });
  const gitViewer = screen.getByTestId("git-read-only-diff-viewer");
  await waitFor(() => expect(gitViewer).toHaveTextContent("new git"));
  expect(screen.queryByTestId("agent-read-only-diff-viewer")).not.toBeInTheDocument();
  act(() => {
    store.dispatch(gitSlice.actions.gitDiffLoadStarted({ path: "/ws/diff.ts", requestId: "b" }));
  });
  expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(gitViewer);
  fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
  expect(screen.queryByTestId("git-read-only-diff-viewer")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Filters" })).toHaveAttribute("aria-expanded", "true");
  fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
  // The existing portal switches between dock and fallback host; the provider,
  // not textarea DOM identity, owns draft continuity across those switches.
  expect(screen.getByPlaceholderText("Type a message for pi...")).toHaveValue(
    "unsent session draft",
  );

  expect(native.listeners.get("artifact-backup")?.size).toBe(1);
  await act(async () => {
    for (const listener of native.listeners.get("artifact-backup") ?? [])
      listener({ payload: { ...backup, sequence: 3 } });
  });
  expect(
    screen.queryByRole("status", { name: "Artifact Drive backup unavailable" }),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
  await screen.findByRole("dialog");
  const qaGate = screen.getByRole("checkbox", { name: /QA.*smoke/i });
  fireEvent.click(qaGate);
  expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(true);
  expect(localStorage.getItem("pivan.kanban-default-qa-smoke-gate")).toBe("true");
  for (const event of [
    "file-changed",
    "ci-monitor:snapshot",
    "workspace-git-background",
    "artifact-backup",
  ]) {
    expect(native.listeners.get(event)?.size, event).toBe(1);
  }
  // Selected-workspace observation discovers enrollment independently of old task requests.
  expect(native.listeners.get("remote-ci-monitor:snapshot")?.size ?? 0).toBe(1);
  fireEvent.click(screen.getByRole("button", { name: /Reset workspace/i }));
  fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
  expect(
    native.invoke.mock.calls.some(([command]) => command === "reset_workspace_and_restart"),
  ).toBe(false);
  fireEvent.keyDown(window, { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
  expect(store.getState().selection).toEqual(selection);
  // Two actual workspace commands share the real generation guard; only IO is delayed.
  let finishOld!: (value: typeof workspace) => void;
  native.invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishOld = resolve;
      }),
  );
  const oldRefresh = store.dispatch(refreshWorkspaceSummary());
  await act(async () => {
    await store.dispatch(refreshWorkspaceSummary());
  });
  await act(async () => {
    finishOld(makeWorkspaceSummary({ root: "/stale" }));
    await oldRefresh;
  });
  expect(store.getState().workspace.summary?.root).toBe("/ws");
  expect(screen.getByPlaceholderText("Type a message for pi...")).toHaveValue(
    "unsent session draft",
  );
  expect(store.getState().tabs.byId["project:/ws/composition.md"]).toMatchObject({
    content: "# Composition document\n\nProtected fixture content.",
  });
  expect(store.getState().selection).toEqual(selection);
  // A creator arrives as facts only; Open must use the real provider selection
  // gesture, not only Redux live-session intent (which leaves the old tab active).
  const backgroundCreatorId = "guided-create-task-request-background";
  act(() => {
    store.dispatch(sessionConnected(backgroundCreatorId));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 777,
        rpcSessionId: backgroundCreatorId,
        label: "Background creator",
      }),
    );
    store.dispatch(
      notificationPush({
        id: "creator-open",
        type: "info",
        message: "Background creator ready",
        openCreator: {
          workspaceRoot: "/ws",
          rpcSessionId: backgroundCreatorId,
          cockpitSessionId: 777,
        },
      }),
    );
  });
  expect(screen.getByPlaceholderText("Type a message for pi...")).toHaveValue(
    "unsent session draft",
  );
  fireEvent.click(screen.getByRole("button", { name: /^Open$/ }));
  await waitFor(() => expect(store.getState().harness.liveCockpitSessionId).toBe(777));
  expect(screen.getByRole("tab", { name: /Background creator/ })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  expect(store.getState().uiPrefs.notifications.some((entry) => entry.id === "creator-open")).toBe(
    false,
  );
  fireEvent.mouseDown(document.querySelector(".window-drag-strip")!, { button: 0 });
  expect(native.drag).toHaveBeenCalledOnce();
  // Connected removal regression: real Editor/store/projection under admitted DNS
  // failure, beyond two former recovery intervals. Only transport/time are replaced.
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  autoSyncEnabled = true;
  await act(async () => {
    await store.dispatch(applyWorkspaceAutoSync());
  });
  act(() => {
    for (const listener of native.listeners.get("workspace-git-background") ?? [])
      listener({
        payload: {
          workspaceRoot: workspace.root,
          generation: 1,
          revision: 0,
          sequence: 2,
          enabled: true,
          running: false,
          lastAttemptAt: 1,
          refreshOpportunity: 0,
          outcome: {
            id: 2,
            reason: "scheduled-refresh",
            status: "error",
            messages: [],
            error: "Could not resolve host: github.com",
            failureCount: 1,
            completedAt: Date.now(),
          },
        },
      });
  });
  expect(store.getState().git.currentGitSyncDiagnostic?.message).toContain(
    "Could not resolve host",
  );
  const syncCalls = () =>
    native.invoke.mock.calls.filter(([name]) =>
      [
        "sync_workspace_on_pi_start",
        "sync_workspace_on_pi_turn_done",
        "sync_workspace_harness_changes",
      ].includes(name),
    ).length;
  const beforeCadence = syncCalls();
  vi.useFakeTimers();
  try {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_001);
    });
    fireEvent.click(screen.getByRole("button", { name: "Scheduler" }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByRole("article", { name: "Network recovery" })).not.toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
    fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
    expect(syncCalls()).toBe(beforeCadence);
    expect(document.querySelector(".network-availability-indicator")).toBeNull();
    expect(
      readFrontendSchedulerObservations().some(({ jobId }) => jobId === "network-recovery"),
    ).toBe(false);
    expect(store.getState()).not.toHaveProperty("networkAvailability");
  } finally {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  }
  await act(async () => mounted.unmount());
  expect(native.invoke).toHaveBeenCalledWith("get_storage_usage");
  expect(unexpected).toEqual(new Set());
  expect([...native.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
});
