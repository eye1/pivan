import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { EditorArea } from "../surfaces/EditorArea";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { gitSlice } from "../features/git/state/gitSlice";
import {
  gitDiffTabOpened,
  logAutoRefreshChanged,
  logPreviewOpened,
  tabOpened,
  userTabActivated,
} from "../features/editor/state/tabsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import type { LogTailSnapshot } from "../shared/logTail";
import { createTestStore } from "./factories/store";
import { makeProjectFileTab, makeWorkspaceSummary } from "./factories/index";
import { chartLatest, chartPoints, resetMemoryChartMock } from "./factories/memoryChartMock";
import { memorySnapshot } from "./factories/memorySnapshot";
import { openIndicatorDetails, renderWithProviders, installResizeObserverMock } from "./test-utils";

const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock({ openPiSession: () => "editor-session" });
});
const native = vi.hoisted(() => ({
  invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>(),
  cleanupDiff: vi.fn(),
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => vi.fn()) }));
vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);
vi.mock("@monaco-editor/react", () => ({ default: () => <div data-testid="monaco" /> }));
vi.mock("../features/cockpit/ui/TaskCockpitPane", () => ({
  TaskCockpitPane: () => <h2>Cockpit body</h2>,
}));
vi.mock("../features/kanban/ui/KanbanBoardPane", () => ({
  KanbanBoardPane: () => <h2>Kanban body</h2>,
}));
vi.mock("../services/window", () => ({ isWindowDisplayed: async () => true }));
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../features/git/state/explicitCleanup", () => ({
  requestHarnessGitCleanup: native.cleanupDiff,
}));

const file = makeProjectFileTab({
  id: "file",
  name: "file.ts",
  path: "/ws/file.ts",
  isMarkdown: false,
});
const log: LogTailSnapshot = {
  state: "ready",
  path: "/ws/tool.log",
  text: "live log",
  size: 8,
  start: 0,
  version: "1",
  omittedPrefix: false,
  message: null,
};
const history = { id: "old", path: "/archive/old.jsonl", label: "Archived design", timestamp: "" };
const button = (name: string) => screen.getByRole("button", { name });
const commandKey = (key: string) => fireEvent.keyDown(window, { key, metaKey: true });
const count = (name: string) =>
  native.invoke.mock.calls.filter(([command]) => command === name).length;

function ConnectedEditor() {
  return <EditorArea kanban={useEditorKanban()} />;
}

function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  return { store, show: () => renderWithProviders(<ConnectedEditor />, { store }) };
}

beforeEach(() => {
  localStorage.clear();
  installResizeObserverMock();
  resetMemoryChartMock();
  native.cleanupDiff.mockClear();
  shell.reset();
  native.invoke.mockReset().mockImplementation(async (command, args) => {
    switch (command) {
      case "get_memory_snapshot":
        return memorySnapshot();
      case "read_log_tail":
        return log;
      case "get_pivan_worktree_root_info":
        return { root: "/worktrees" };
      case "pi_rpc_get_available_models_snapshot":
        return { models: [] };
      case "pi_rpc_get_settings_snapshot":
        return { settings: {} };
      case "pi_rpc_list_sessions_snapshot":
        return { sessions: args?.query ? [history] : [] };
      case "pi_rpc_resolve_session_path":
        return args?.sessionPath;
      case "read_workspace_asset_data_url":
        return "data:image/png;base64,new";
    }
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("navigates from the startup board through Cockpit and the recalled Editor without remounting memory", async () => {
  const { store, show } = setup();
  const { container } = show();
  await act(async () => {});
  expect(screen.getByRole("heading", { name: "Kanban body" })).toBeVisible();
  const trigger = container.querySelector(".memory-indicator")!;
  openIndicatorDetails(trigger);
  const latest = chartLatest();
  expect(latest).toBeDefined();
  fireEvent.keyDown(trigger, { key: "Escape" });

  commandKey("5");
  expect(screen.getByRole("heading", { name: "Cockpit body" })).toBeVisible();
  expect(button("Open live cockpit")).toHaveAttribute("aria-pressed", "true");
  commandKey("7");
  expect(screen.getByText("No file to view")).toBeVisible();
  expect(screen.getByText("Open a file from Sidebar Files to edit or view it here.")).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Cockpit body" })).toBeNull();
  act(() => store.dispatch(tabOpened(file)));
  expect(screen.getByTestId("monaco")).toBeVisible();
  commandKey("6");
  fireEvent.click(button("Open Kanban board"));
  expect(button("Open Kanban board")).toHaveAttribute("aria-pressed", "true");
  expect(screen.queryByTestId("monaco")).toBeNull();
  expect(store.getState().tabs.activeTabId).toBe(file.id);
  fireEvent.click(button("Open Editor"));
  expect(button("Open Editor")).toHaveAttribute("aria-pressed", "true");
  expect(button("Open live cockpit")).toHaveAttribute("aria-pressed", "false");
  expect(button("Open Kanban board")).toHaveAttribute("aria-pressed", "false");
  expect(screen.queryByRole("heading", { name: "Kanban body" })).toBeNull();
  expect(store.getState().tabs.activeTabId).toBe(file.id);
  fireEvent.click(button("Open live cockpit"));
  fireEvent.click(button("Open Kanban board"));
  act(() => store.dispatch(userTabActivated(LIVE_COCKPIT_TAB_ID)));
  expect(screen.getByRole("heading", { name: "Cockpit body" })).toBeVisible();
  expect(store.getState().uiPrefs.cockpitVisible).toBe(true);
  expect(container.querySelector(".memory-indicator")).toBe(trigger);
  openIndicatorDetails(trigger);
  expect(chartLatest()).toEqual(latest);
  expect(count("get_memory_snapshot")).toBe(1);
});

it("connects saved hidden startup and Settings toggles to the continuously mounted memory collector", async () => {
  vi.useFakeTimers();
  localStorage.setItem("pivan.memory-indicator-visible", "false");
  const { container } = setup().show();
  await act(async () => {});
  expect(container.querySelector(".memory-indicator")).toBeNull();
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  fireEvent.click(button("App Settings"));
  await act(async () => {});
  const toggle = screen.getByRole("checkbox", { name: "Show memory indicator" });
  expect(toggle).not.toBeChecked();
  fireEvent.click(toggle);
  const trigger = container.querySelector(".memory-indicator")!;
  expect(trigger).toHaveTextContent("96M");
  openIndicatorDetails(trigger);
  expect(chartPoints()).toHaveLength(2);
  fireEvent.click(toggle);
  expect(container.querySelector(".memory-indicator")).toBeNull();
  expect(screen.queryByRole("dialog", { name: "Memory details" })).toBeNull();
  fireEvent.click(toggle);
  expect(screen.queryByRole("dialog", { name: "Memory details" })).toBeNull();
  expect(button("Scheduler")).toBeEnabled();
  expect(button("About Pivan")).toBeEnabled();
  expect(count("get_memory_snapshot")).toBe(2);
  const settings = screen.getByRole("dialog", { name: "App Settings" });
  fireEvent.click(within(settings).getByRole("button", { name: "Close" }));
  expect(settings).not.toBeInTheDocument();
});

it("releases real log refresh behind every other surface and restores the same preview lifetime", async () => {
  vi.useFakeTimers();
  const { store, show } = setup();
  store.dispatch(logPreviewOpened({ workspace: "/ws", lifetime: "composition", snapshot: log }));
  const id = store.getState().tabs.activeTabId!;
  show();
  const text = () => screen.getByRole("region", { name: "Log text" });
  const autoRefresh = () => screen.getByRole("checkbox", { name: "Auto-refresh" });
  const reads = () => count("read_log_tail");
  await act(async () => {});
  expect(reads()).toBe(1);
  expect(button("Open Editor")).toHaveAttribute("aria-pressed", "true");
  expect(button("Refresh")).toHaveAttribute("title", "Refresh log");
  expect(screen.queryByRole("button", { name: "Refresh content" })).toBeNull();
  const hide = [
    () => fireEvent.click(button("Open Kanban board")),
    () => fireEvent.click(button("Open live cockpit")),
    () => store.dispatch(gitDiffTabOpened({ path: "/ws/change.ts" })),
    () => store.dispatch(tabOpened(file)),
  ];
  for (const [index, leave] of hide.entries()) {
    act(() => {
      leave();
    });
    expect(screen.queryByRole("region", { name: "Log text" })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: "Auto-refresh" })).toBeNull();
    if (index === 0) expect(store.getState().tabs.activeTabId).toBe(id);
    const before = reads();
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    expect(reads()).toBe(before);
    if (index === 3) act(() => store.dispatch(userTabActivated(id)));
    else fireEvent.click(button("Open Editor"));
    await act(async () => {});
    expect(reads()).toBe(before + 1);
    expect(text()).toHaveTextContent(log.text);
    expect(autoRefresh()).toBeChecked();
  }
  act(() => store.dispatch(logAutoRefreshChanged({ tabId: id, enabled: false })));
  const retained = store.getState().tabs.byId[id];
  const before = reads();
  fireEvent.click(button("Open Kanban board"));
  commandKey("7");
  await act(async () => vi.advanceTimersByTimeAsync(5000));
  expect(reads()).toBe(before);
  expect(autoRefresh()).not.toBeChecked();
  expect(store.getState().tabs.byId[id]).toEqual(retained);
});

it("opens New AI Session through the keyboard, searches older history, and hands off exactly that file", async () => {
  setup().show();
  expect(fireEvent.keyDown(window, { key: "t", metaKey: true, shiftKey: true })).toBe(true);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(shell.value.openPiSession).not.toHaveBeenCalled();
  expect(fireEvent.keyDown(window, { key: "N", metaKey: true, shiftKey: true })).toBe(false);
  const dialog = within(await screen.findByRole("dialog", { name: "New AI Session" }));
  fireEvent.click(dialog.getByRole("radio", { name: /Resume existing session/ }));
  const start = dialog.getByRole("button", { name: "Start resume existing session" });
  expect(start).toBeDisabled();
  fireEvent.change(dialog.getByLabelText("Search all local sessions"), {
    target: { value: "  Archived  " },
  });
  fireEvent.click(await dialog.findByRole("radio", { name: /Archived design/ }));
  expect(native.invoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
    query: "Archived",
    picker: expect.objectContaining({ scope: expect.any(String), generation: expect.any(Number) }),
  });
  fireEvent.click(start);
  await waitFor(() =>
    expect(shell.value.openPiSession).toHaveBeenCalledExactlyOnceWith({
      showCockpit: true,
      overrides: undefined,
      canLand: expect.any(Function),
      resumeSession: history,
    }),
  );
});

it("refreshes the visible image through its disk port without replacing the active tab", async () => {
  const { store, show } = setup();
  const image = makeProjectFileTab({
    kind: "task-artifact",
    name: "overview.png",
    path: "/ws/overview.png",
    isMarkdown: false,
    isImage: true,
    isReadOnly: true,
    imageUrl: "data:image/png;base64,old",
  });
  store.dispatch(tabOpened(image));
  show();
  const preview = screen.getByRole("img", { name: image.name });
  expect(preview).toHaveAttribute("src", image.imageUrl);
  fireEvent.click(button("Refresh content"));
  await waitFor(() => expect(preview).toHaveAttribute("src", "data:image/png;base64,new"));
  expect(store.getState().tabs.activeTabId).toBe(image.id);
});

it("keeps the selected diff image through the same file's refresh", () => {
  const { store, show } = setup();
  const path = "/ws/image.png";
  store.dispatch(gitDiffTabOpened({ path }));
  const start = () =>
    store.dispatch(gitSlice.actions.gitDiffLoadStarted({ path, requestId: "image-refresh" }));
  start();
  store.dispatch(
    gitSlice.actions.gitDiffLoaded({
      path,
      requestId: "image-refresh",
      original: "",
      modified: "",
      preview: { kind: "image", source: "working-tree", mime: "image/png", data: "YWJj" },
      notice: null,
    }),
  );
  show();
  const image = screen.getByRole("img", { name: /image.png/ });
  expect(screen.queryByTestId("git-read-only-diff-viewer")).toBeNull();
  act(() => {
    start();
  });
  expect(screen.getByRole("img", { name: /image.png/ })).toBe(image);
  expect(screen.queryByText("Loading diff")).toBeNull();
});

it("keeps the active diff viewer, selection and scroll on same-path refresh, not on other tabs", () => {
  const { store, show } = setup();
  store.dispatch(tabOpened(file));
  const path = "/ws/change.ts";
  store.dispatch(gitDiffTabOpened({ path }));
  const diffId = store.getState().tabs.activeTabId!;
  const load = () =>
    store.dispatch(gitSlice.actions.gitDiffLoadStarted({ path, requestId: "refresh" }));
  const settle = () =>
    store.dispatch(
      gitSlice.actions.gitDiffLoaded({
        path,
        requestId: "refresh",
        original: "",
        modified: "new file",
        notice: "New file — no HEAD version yet.",
      }),
    );
  load();
  settle();
  const { container } = show();
  const viewer = screen.getByTestId("git-read-only-diff-viewer");
  expect(viewer).toHaveClass(
    "read-only-diff-viewer--syntax-highlighted",
    "read-only-diff-viewer--unified",
  );
  expect(viewer).toHaveTextContent("new file");
  expect(native.cleanupDiff).toHaveBeenCalledExactlyOnceWith(expect.any(Function), path);
  expect(screen.queryByTestId("monaco")).toBeNull();
  const scroll = viewer.parentElement!;
  const text = viewer.querySelector("pre")!.firstChild!;
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.selectNodeContents(text);
  selection.removeAllRanges();
  selection.addRange(range);
  scroll.scrollTop = 80;
  for (const update of [load, settle]) {
    act(() => {
      update();
    });
    expect(screen.queryByText("Loading diff")).toBeNull();
    expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(viewer);
    expect(viewer.parentElement).toBe(scroll);
    expect(scroll.scrollTop).toBe(80);
    expect(viewer.querySelector("pre")?.firstChild).toBe(text);
    expect(selection.anchorNode).toBe(text);
    expect(screen.getByText("New file — no HEAD version yet.")).toBeVisible();
  }
  act(() => store.dispatch(gitDiffTabOpened({ path: "/ws/other.ts" })));
  expect(viewer).not.toBeInTheDocument();
  expect(container.querySelectorAll(".tab-panel-inner.is-active")).toHaveLength(1);
  act(() => store.dispatch(userTabActivated(diffId)));
  fireEvent.click(button("Open Editor"));
  expect(screen.queryByTestId("git-read-only-diff-viewer")).toBeNull();
  expect(screen.getAllByTestId("monaco")).toHaveLength(1);
});
