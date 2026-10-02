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
import { recheckWorkspaceDrift } from "../features/preferences/state/workspaceDriftThunks";
import { installResizeObserverMock } from "./test-utils";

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
  const unexpected = new Set<string>();
  let templateStatus = "warning";
  native.invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "scan_current_workspace":
        return workspace;
      case "check_workspace_template_drift":
        return {
          id: "workspace-template",
          title: "Workspace template drift",
          severity: "warning",
          status: templateStatus,
          explanation: "Read-only fixture template check",
          command: null,
          outputSummary:
            templateStatus === "warning" ? "changed: AGENTS.md" : "extras informational",
          remediationCommand: null,
          docsUrl: null,
          retryable: true,
        };
      case "get_workspace_auto_sync":
        return { workspaceRoot: workspace.root, enabled: false, revision: 0 };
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
      case "pi_rpc_task_created_snapshot":
        return { status: "unsupported", receipts: [] };
      case "read_workspace_directory":
      case "task_successor_operation":
      case "task_start_pending":
      case "list_all_git_changes":
        return [];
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
  await screen.findByRole("status", { name: "Workspace template warning" });
  expect(
    native.invoke.mock.calls.filter(([name]) => name === "check_workspace_template_drift"),
  ).toEqual([["check_workspace_template_drift", { workspacePath: workspace.root }]]);
  expect(
    native.invoke.mock.calls.some(
      ([name]) => name === "run_prerequisite_checks" || name === "run_pi_readiness_check",
    ),
  ).toBe(false);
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

  fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
  await screen.findByRole("dialog");
  const settings = screen.getByRole("dialog", { name: "App Settings" });
  expect(within(settings).queryByRole("region", { name: "Current workspace template" })).toBeNull();
  expect(within(settings).queryByRole("button", { name: "Recheck" })).toBeNull();
  expect(screen.getByRole("status", { name: "Workspace template warning" })).toBeTruthy();
  expect(
    native.invoke.mock.calls.filter(([name]) => name === "check_workspace_template_drift"),
  ).toHaveLength(1);
  templateStatus = "passed";
  // About owns the Recheck UI (covered by AboutDialog's connected story).
  // Keep this real-shell story proving the shared command clears its banner.
  await act(async () => {
    await store.dispatch(recheckWorkspaceDrift());
  });
  expect(store.getState().workspaceDrift.check?.status).toBe("passed");
  expect(
    native.invoke.mock.calls.filter(([name]) => name === "check_workspace_template_drift"),
  ).toHaveLength(2);
  expect(screen.queryByRole("status", { name: "Workspace template warning" })).toBeNull();
  const qaGate = screen.getByRole("checkbox", { name: /QA.*smoke/i });
  fireEvent.click(qaGate);
  expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(true);
  expect(localStorage.getItem("pivan.kanban-default-qa-smoke-gate")).toBe("true");
  for (const event of ["file-changed", "ci-monitor:snapshot"]) {
    expect(native.listeners.get(event)?.size, event).toBe(1);
  }
  // No remote request exists in this fixture: the real remote workflow stays idle.
  expect(native.listeners.get("remote-ci-monitor:snapshot")?.size ?? 0).toBe(0);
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
  fireEvent.mouseDown(document.querySelector(".window-drag-strip")!, { button: 0 });
  expect(native.drag).toHaveBeenCalledOnce();
  await act(async () => mounted.unmount());
  expect(unexpected).toEqual(new Set());
  expect([...native.listeners.values()].every((listeners) => listeners.size === 0)).toBe(true);
});
