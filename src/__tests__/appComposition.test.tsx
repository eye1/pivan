import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  const workspace = makeWorkspaceSummary();
  const unexpected = new Set<string>();
  native.invoke.mockImplementation(async (command: string) => {
    switch (command) {
      case "scan_current_workspace":
        return workspace;
      case "read_workspace_file":
        return "# Composition document\n\nProtected fixture content.";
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
  fireEvent.click(screen.getByRole("button", { name: "App Settings" }));
  await screen.findByRole("dialog");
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
