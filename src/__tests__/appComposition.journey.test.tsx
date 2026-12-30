import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import App from "../App";
import { openFile } from "../features/editor/commands";
import { gitDiffTabOpened } from "../features/editor/state/tabsSlice";
import { gitSlice } from "../features/git/state/gitSlice";
import {
  sessionConnected,
  sessionConnecting,
} from "../features/session-interaction/state/piRpcSlice";
import { refreshWorkspaceSummary } from "../features/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import { notificationPush } from "../store/slices/uiPrefsSlice";
import { applyClaudeCodeSubscription } from "../store/thunks/claudeCodeSubscriptionThunks";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { memorySnapshot } from "./factories/memorySnapshot";
import { makeTaskSummary, makeEpicSummary, makeKanbanMetadata } from "./factories/index";
import { installResizeObserverMock } from "./test-utils";

const native = vi.hoisted(() => ({
  invoke: vi.fn(),
  listeners: new Map<string, Set<(event: { payload: unknown }) => void>>(),
  drag: vi.fn(async () => undefined),
}));
let fixtureStore: ReturnType<typeof createTestStore>;
vi.mock("../store/store", () => ({
  get store() {
    return fixtureStore;
  },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@tauri-apps/api/event", () => ({
  emit: vi.fn(async (name: string) => {
    if (name === "native-edit-menu-state") return;
    unexpected.add(`emit:${name}`);
    throw new Error(`Unconfigured native event: ${name}`);
  }),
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

const DRAFT = "unsent session draft";
const COMPOSER = "Type a message for pi...";
let unexpected = new Set<string>();

afterEach(() => {
  cleanup();
  localStorage.clear();
  expect(unexpected).toEqual(new Set());
  native.listeners.clear();
  native.invoke.mockReset();
  native.drag.mockClear();
});

function configureNative(
  workspace: ReturnType<typeof makeWorkspaceSummary>,
  sync: { enabled: boolean },
) {
  unexpected = new Set<string>();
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
      case "get_duty":
        return true;
      case "duty_take_launches":
        return [];
      case "check_workspace_template_drift":
        expect(args).toEqual({ workspacePath: workspace.root });
        return {
          workspaceRoot: workspace.root,
          checkedRequiredFileCount: 2,
          missingRequiredFiles: [],
          changedRequiredFiles: [],
        };
      case "get_workspace_git_background":
        expect(args).toBeUndefined();
        return {
          workspaceRoot: workspace.root,
          generation: 1,
          sequence: 1,
          enabled: sync.enabled,
          running: false,
          lastAttemptAt: null,
          refreshOpportunity: 0,
          outcome: null,
        };
      case "get_claude_code_subscription":
        expect(args).toBeUndefined();
        return { enabled: false, webSearch: false, revision: 0, presence: "present", reason: null };
      case "get_keep_awake_status":
        expect(args).toBeUndefined();
        return { enabled: false, holding: false };
      case "get_speak_notifications":
        expect(args).toBeUndefined();
        return false;
      case "get_needs_you_notifications":
        expect(args).toBeUndefined();
        return true;
      case "set_needs_you_notifications":
        expect(args).toEqual({ enabled: false });
        return false;
      case "get_task_cleanup_preferences":
        expect(args).toBeUndefined();
        return {
          revision: 0,
          policy: {
            worktreeSeconds: 21600,
            disposableScratchSeconds: 21600,
            evidenceScratchSeconds: 604800,
            originBranchSeconds: 604800,
            systemTempSeconds: 86400,
          },
        };
      case "get_web_inspector_status":
        expect(args).toBeUndefined();
        return { available: true, enabled: false, reason: null };
      case "get_workspace_source_available":
        expect(args).toEqual({ workspaceRoot: workspace.root });
        return false;
      case "get_scheduler_observations":
        return [];
      case "pi_rpc_composer_input":
        return null;
      case "pi_rpc_duty_session":
        expect(args).toStrictEqual({ sessionId: expect.any(String) });
        return null;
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
      case "pi_rpc_session_relations":
        expect(args).toBeUndefined();
        return { creators: [], tasks: [] };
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
      case "frontend_recovery_begin":
        return {
          backendId: "composition-native",
          workspaceRoot: workspace.root,
          lease: { document: 1, workspaceEpoch: 1 },
          checkpoint: null,
        };
      default:
        unexpected.add(command);
        throw new Error(`Unconfigured native boundary: ${command}`);
    }
  });
}

async function mountShell() {
  installResizeObserverMock();
  const store = createTestStore();
  fixtureStore = store;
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
  const sync = { enabled: false };
  configureNative(workspace, sync);
  store.dispatch(workspaceLoaded(workspace));
  const selection = store.getState().selection;
  const mounted = render(
    <Provider stabilityCheck="always" store={store}>
      <App />
    </Provider>,
  );
  await screen.findByRole("button", { name: "App Settings" });
  const openComposition = () =>
    act(async () => {
      await store.dispatch(openFile({ path: "/ws/composition.md", source: "project" })).unwrap();
    });
  const openDraftSession = async (id = "fixture-session", label = "Fixture session") => {
    await act(async () => {
      store.dispatch(sessionConnecting(id));
      store.dispatch(sessionConnected(id));
      store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 77, rpcSessionId: id, label }));
    });
    fireEvent.click(screen.getByRole("button", { name: /AI Sessions/ }));
    fireEvent.click(await screen.findByText(label));
    fireEvent.change(await screen.findByPlaceholderText(COMPOSER), { target: { value: DRAFT } });
  };
  return {
    store,
    task,
    workspace,
    selection,
    sync,
    mounted,
    openComposition,
    openDraftSession,
  };
}

const openKanban = () => fireEvent.click(screen.getByRole("button", { name: "Open Kanban board" }));
const openCockpit = () =>
  fireEvent.click(screen.getByRole("button", { name: "Open live cockpit" }));
const expectDraft = () => expect(screen.getByPlaceholderText(COMPOSER)).toHaveValue(DRAFT);
const taskCard = () => screen.getByText("composition-task").closest("article")!;
const invoked = (name: string) => native.invoke.mock.calls.some(([command]) => command === name);

describe("actual app shell composition", () => {
  it("keeps an unsent session draft across Kanban and Cockpit navigation", async () => {
    const { store, openComposition, openDraftSession } = await mountShell();
    await openComposition();
    expect(store.getState().tabs).toMatchObject({ activeTabId: "project:/ws/composition.md" });
    await openDraftSession();
    openKanban();
    expect(store.getState().harness.piRpcSessionIds).toEqual([77]);
    openCockpit();
    expect(await screen.findByPlaceholderText(COMPOSER)).toHaveValue(DRAFT);
  });

  it("opens Kanban filters and analytics and leaves state untouched when a task start is cancelled", async () => {
    const { store, workspace, task } = await mountShell();
    openKanban();
    const filters = screen.getByRole("button", { name: "Filters" });
    expect(filters).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(filters);
    expect(filters).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Velocity" }));
    expect(screen.getByRole("dialog", { name: "Kanban analytics" })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "6", metaKey: true });
    expect(screen.queryByRole("dialog", { name: "Kanban analytics" })).not.toBeInTheDocument();
    await act(async () => {
      await store.dispatch(applyClaudeCodeSubscription({ kind: "read" }));
    });
    const beforeStart = store.getState();
    fireEvent.click(within(taskCard()).getByRole("button", { name: "Start task" }));
    const startDialog = await screen.findByRole("form", {
      name: "Kanban start task confirmation",
    });
    expect(store.getState().kanbanStartDialog.target).toEqual({
      workspaceRoot: workspace.root,
      taskPath: task.path,
    });
    fireEvent.click(within(startDialog).getByRole("button", { name: "Cancel" }));
    expect(startDialog).not.toBeInTheDocument();
    const afterCancel = store.getState();
    for (const slice of Object.keys(beforeStart) as (keyof typeof beforeStart)[]) {
      if (slice !== "kanbanStartDialog") expect(afterCancel[slice], slice).toBe(beforeStart[slice]);
    }
    expect(afterCancel.kanbanStartDialog).toEqual({ target: null, pending: false, failure: null });
    expect(invoked("pi_rpc_start_session")).toBe(false);
  });

  it("closes task details when the task disappears and opens its checklist when it returns", async () => {
    const { store, workspace, task, selection } = await mountShell();
    openKanban();
    fireEvent.click(within(taskCard()).getByText("Details"));
    act(() => store.dispatch(workspaceLoaded({ ...workspace, epics: [] })));
    expect(screen.queryByLabelText("Kanban task detail")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Start task" })).not.toBeInTheDocument();
    expect(store.getState().selection).toEqual(selection);
    act(() => store.dispatch(workspaceLoaded(workspace)));
    fireEvent.click(within(taskCard()).getByText("Details"));
    fireEvent.click(within(screen.getByLabelText("Kanban task detail")).getByText("Checklist"));
    await waitFor(() =>
      expect(store.getState().tabs.activeTabId).toBe(`task-artifact:${task.path}/checklist.md`),
    );
    expect(screen.queryByRole("button", { name: "Filters" })).not.toBeInTheDocument();
    expect(store.getState().selection).toEqual(selection);
  });

  it("keeps one Git diff viewer through reloads and closes it on navigation", async () => {
    const { store, openDraftSession } = await mountShell();
    await openDraftSession();
    openKanban();
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    await act(async () => {
      store.dispatch(gitDiffTabOpened({ path: "/ws/diff.ts" }));
    });
    const gitViewer = screen.getByTestId("git-read-only-diff-viewer");
    await waitFor(() => expect(gitViewer).toHaveTextContent("new git"));
    act(() => {
      store.dispatch(gitSlice.actions.gitDiffLoadStarted({ path: "/ws/diff.ts", requestId: "b" }));
    });
    expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(gitViewer);
    openKanban();
    expect(screen.queryByTestId("git-read-only-diff-viewer")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Filters" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    openCockpit();
    expectDraft();
  });

  it("wires App Settings choices and listeners without resetting the workspace on cancel", async () => {
    const { store, selection } = await mountShell();
    fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
    const settings = await screen.findByRole("dialog");
    const sourceChoice = within(settings).getByRole("switch", {
      name: "Pivan source available for changes",
    });
    await waitFor(() => expect(sourceChoice).toBeEnabled());
    expect(sourceChoice).not.toBeChecked();
    const notifications = within(settings).getByRole("checkbox", {
      name: "Needs-you notifications",
    });
    await waitFor(() => expect(notifications).toBeChecked());
    fireEvent.click(notifications);
    await waitFor(() => expect(notifications).not.toBeChecked());
    expect(invoked("set_needs_you_notifications")).toBe(true);
    fireEvent.click(
      within(settings).getByRole("checkbox", { name: "Show approval options at task start" }),
    );
    expect(store.getState().uiPrefs.showKanbanStartApprovalOptions).toBe(true);
    expect(localStorage.getItem("pivan.kanban-show-start-approval-options")).toBe("true");
    for (const event of [
      "file-changed",
      "ci-monitor:snapshot",
      "workspace-git-background",
      "needs-you-clicked",
      "keep-awake:status-changed",
    ]) {
      expect(native.listeners.get(event)?.size, event).toBe(1);
    }
    expect(native.listeners.get("remote-ci-monitor:snapshot")?.size ?? 0).toBe(1);
    fireEvent.click(screen.getByRole("button", { name: /Reset workspace/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(invoked("reset_workspace_and_restart")).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(store.getState().selection).toEqual(selection);
  });

  it("keeps the notification preference acknowledged when Settings reopens during a save", async () => {
    await mountShell();
    const invoke = native.invoke.getMockImplementation();
    if (!invoke) throw new Error("Missing native fixture");
    let persisted = true;
    let finishSave!: (value: boolean) => void;
    const pending = new Promise<boolean>((resolve) => {
      finishSave = resolve;
    });
    native.invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "get_needs_you_notifications") return persisted;
      if (command === "set_needs_you_notifications") {
        if (persisted === false) throw new Error("Could not write preference");
        persisted = await pending;
        return persisted;
      }
      return invoke(command, args);
    });
    async function openSettings() {
      fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
      return within(await screen.findByRole("dialog")).getByRole("checkbox", {
        name: "Needs-you notifications",
      });
    }
    const first = await openSettings();
    await waitFor(() => expect(first).toBeEnabled());
    fireEvent.click(first);
    expect(first).toBeDisabled();
    expect(first).toBeChecked();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    const reopened = await openSettings();
    expect(reopened).toBeDisabled();
    await act(async () => finishSave(false));
    await waitFor(() => expect(reopened).toBeEnabled());
    expect(reopened).not.toBeChecked();
    fireEvent.click(reopened);
    await waitFor(() =>
      expect(screen.getByText(/Could not save needs-you notifications/)).toBeVisible(),
    );
    expect(reopened).not.toBeChecked();
  });

  it("saves spoken notifications independently and keeps the last value on failure", async () => {
    await mountShell();
    const invoke = native.invoke.getMockImplementation();
    if (!invoke) throw new Error("Missing native fixture");
    let spoken = false;
    native.invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "get_speak_notifications") return spoken;
      if (command === "set_speak_notifications") {
        if (spoken) throw new Error("Read-only settings");
        expect(args).toEqual({ enabled: true });
        spoken = true;
        return spoken;
      }
      return invoke(command, args);
    });
    fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
    const settings = within(await screen.findByRole("dialog"));
    const speech = settings.getByRole("checkbox", { name: "Speak notifications" });
    const needsYou = settings.getByRole("checkbox", { name: "Needs-you notifications" });
    await waitFor(() => expect(speech).toBeEnabled());
    expect(speech).not.toBeChecked();
    await waitFor(() => expect(needsYou).toBeChecked());
    fireEvent.click(needsYou);
    await waitFor(() => expect(needsYou).not.toBeChecked());
    fireEvent.click(speech);
    await waitFor(() => expect(speech).toBeChecked());
    expect(needsYou).not.toBeChecked();
    fireEvent.click(speech);
    expect(await settings.findByText(/Could not save spoken notifications/)).toBeVisible();
    expect(speech).toBeChecked();
  });

  it("shows a load failure instead of assuming spoken notifications are off", async () => {
    await mountShell();
    const invoke = native.invoke.getMockImplementation();
    if (!invoke) throw new Error("Missing native fixture");
    native.invoke.mockImplementation(async (command: string, args?: unknown) => {
      if (command === "get_speak_notifications") throw new Error("Unreadable settings");
      return invoke(command, args);
    });
    fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
    const settings = within(await screen.findByRole("dialog"));
    expect(await settings.findByText(/Could not load spoken notifications/)).toBeVisible();
    expect(settings.getByRole("checkbox", { name: "Speak notifications" })).toBeDisabled();
  });

  it("ignores a superseded workspace refresh", async () => {
    const { store, workspace, openComposition } = await mountShell();
    await openComposition();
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
    expect(store.getState().tabs.byId["project:/ws/composition.md"]).toMatchObject({
      content: "# Composition document\n\nProtected fixture content.",
    });
  });

  it("opens a background creator from its notification and keeps the other draft", async () => {
    const { store, openDraftSession } = await mountShell();
    await openDraftSession();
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
    expectDraft();
    fireEvent.click(screen.getByRole("button", { name: /^Open$/ }));
    await waitFor(() => expect(store.getState().harness.liveCockpitSessionId).toBe(777));
    expect(screen.getByRole("tab", { name: /Background creator/ })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(
      store.getState().uiPrefs.notifications.some((entry) => entry.id === "creator-open"),
    ).toBe(false);
    fireEvent.mouseDown(document.querySelector(".window-drag-strip")!, { button: 0 });
    expect(native.drag).toHaveBeenCalledOnce();
  });

  it("shows a sync error without starting extra syncs", async () => {
    const { store, workspace, sync } = await mountShell();
    vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    try {
      sync.enabled = true;
      act(() => {
        for (const listener of native.listeners.get("workspace-git-background") ?? [])
          listener({
            payload: {
              workspaceRoot: workspace.root,
              generation: 1,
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
        expect(syncCalls()).toBe(beforeCadence);
      } finally {
        vi.useRealTimers();
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("releases every native listener when the shell unmounts", async () => {
    const { mounted } = await mountShell();
    await act(async () => mounted.unmount());
    expect(native.invoke).toHaveBeenCalledWith("get_storage_usage");
    expect([...native.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
  });
});
