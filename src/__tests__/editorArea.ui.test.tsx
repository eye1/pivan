import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { EditorArea } from "../surfaces/EditorArea";
import { useEditorKanban } from "../app/hooks/useEditorKanban";
import { deliverKeyCommand } from "../app/devBridgeKeys";
import {
  tabMarkdownModeChanged,
  tabOpened,
  userTabClosed,
} from "../features/editor/state/tabsSlice";
import { ciMonitorSlice } from "../features/monitoring/state/ciMonitorSlice";
import { remoteCiMonitorSnapshotReceived } from "../features/monitoring/state/remoteCiMonitorSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore } from "./factories/store";
import {
  makeProjectFileTab,
  makeWorkspaceCiMonitorRecord,
  makeWorkspaceSummary,
} from "./factories/index";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { openIndicatorDetails, renderWithProviders } from "./test-utils";

const native = vi.hoisted(() => ({
  invoke: vi.fn<(command: string) => Promise<unknown>>(async () => undefined),
  openUrl: vi.fn(async () => undefined),
  onShowAbout: vi.fn<(open: () => void) => Promise<() => void>>(),
}));
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: native.invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: native.openUrl }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => vi.fn()) }));
vi.mock("../services/about", async (original) => ({
  ...(await original<typeof import("../services/about")>()),
  onShowAbout: native.onShowAbout,
}));
vi.mock("../features/editor/ui/LocalMonacoEditor", () => ({
  default: () => <div data-testid="monaco" />,
}));
vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);
vi.mock("../features/cockpit/ui/TaskCockpitPane", () => ({
  TaskCockpitPane: () => <h2>Cockpit body</h2>,
}));
vi.mock("../features/kanban/ui/KanbanBoardPane", () => ({ KanbanBoardPane: BoardStub }));

type PublishFilters = ReturnType<typeof useEditorKanban>["onFilterToolbarStateChange"];
function BoardStub({
  onFilterToolbarStateChange: publish,
}: {
  onFilterToolbarStateChange: PublishFilters;
}) {
  const [collapsed, setCollapsed] = useState(true);
  useEffect(() => {
    publish({ filtersCollapsed: collapsed, toggleFilters: () => setCollapsed((value) => !value) });
    return () => publish(null);
  }, [publish, collapsed]);
  return collapsed ? null : <div id="kanban-filter-panel">Board filters</div>;
}

function ConnectedEditor() {
  return <EditorArea kanban={useEditorKanban()} />;
}
function setup(withWorkspace = false) {
  localStorage.clear();
  native.invoke.mockReset().mockImplementation(async (command) => {
    if (command === "pi_rpc_get_available_models_snapshot") return { models: [] };
    if (command === "pi_rpc_get_settings_snapshot") return { settings: {} };
    if (command === "get_keep_awake_status") return { enabled: false, holding: false };
    return undefined;
  });
  native.openUrl.mockClear();
  shell.reset();
  native.onShowAbout.mockReset().mockResolvedValue(vi.fn());
  const store = createTestStore();
  if (withWorkspace) store.dispatch(workspaceLoaded(makeWorkspaceSummary()));
  return { store, show: () => renderWithProviders(<ConnectedEditor />, { store }) };
}
const button = (name: string) => screen.getByRole("button", { name });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("groups toolbar actions and keeps navigation shortcuts and decorative controls accessible", async () => {
  const { container } = setup().show();
  await screen.findByRole("button", { name: /Keep Mac awake.*Off/, pressed: false });
  const toolbar = container.querySelector(".editor-toolbar-actions")!;
  const groups = [...toolbar.querySelectorAll(".editor-toolbar-group")];
  const titles = (scope: Element) =>
    [...scope.querySelectorAll("button[title], .memory-indicator")].map(
      (node) => node.getAttribute("title") ?? "memory-indicator",
    );
  expect(groups.map(titles)).toEqual([
    ["New AI Session (⌘⇧N)", "Filters", "Velocity"],
    ["Open live cockpit (⌘5)", "Open Kanban board (⌘6)", "Open Editor (⌘7)"],
    ["App Settings", "Scheduler", "About Pivan"],
    ["Keep Mac awake while sessions run: Off", "memory-indicator"],
  ]);
  expect(toolbar.querySelectorAll(".editor-action-btn--featured")).toHaveLength(3);
  expect(toolbar.querySelectorAll(".editor-toolbar-divider")).toHaveLength(3);
  expect(groups.at(-1)).toHaveClass("editor-toolbar-group--status");
  expect(groups.at(-1)!.previousElementSibling).toHaveClass("editor-toolbar-divider");
  for (const [name, shortcut, caption] of [
    ["New AI Session", "⌘⇧N", ""],
    ["Open live cockpit", "⌘5", "Cockpit"],
    ["Open Kanban board", "⌘6", "Kanban"],
    ["Open Editor", "⌘7", "Editor"],
  ]) {
    expect(button(name).querySelector(".editor-action-shortcut")).toHaveTextContent(shortcut);
    if (caption) expect(button(name)).toHaveTextContent(caption);
  }
  expect(button("Scheduler")).toHaveAttribute("aria-haspopup", "dialog");
  const dimensions = button("App Settings").querySelector("svg")!;
  for (const name of ["Scheduler", "About Pivan"]) {
    const control = button(name);
    const icon = control.querySelector("svg")!;
    expect(icon).toHaveAttribute("viewBox", "0 0 16 16");
    expect(icon).toHaveAttribute("width", dimensions.getAttribute("width"));
    expect(icon).toHaveAttribute("height", dimensions.getAttribute("height"));
    expect(icon).toHaveAttribute("aria-hidden", "true");
    expect(icon).toHaveAttribute("fill", "none");
    expect(icon).toHaveAttribute("stroke", "currentColor");
    expect(control.querySelector("[tabindex], button, a")).toBeNull();
  }
  await act(async () => {});
});

it("limits the development keyboard driver to the supported shortcuts", async () => {
  setup().show();
  const command = { type: "press-editor-shortcut", selector: ".editor-panel" } as const;
  expect(deliverKeyCommand(command)).toMatchObject({ ok: false });
  expect(button("Open Kanban board")).toHaveAttribute("aria-pressed", "true");
  act(() =>
    expect(deliverKeyCommand({ ...command, key: "7" })).toMatchObject({
      ok: true,
      keyDispatched: "7",
      defaultPrevented: true,
      isTrusted: false,
    }),
  );
  expect(button("Open Editor")).toHaveAttribute("aria-pressed", "true");
  const keydown = vi.fn<(event: KeyboardEvent) => void>();
  window.addEventListener("keydown", keydown, { once: true });
  expect(deliverKeyCommand({ ...command, key: "e" })).toMatchObject({ ok: true, isTrusted: false });
  expect(keydown).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ key: "e", metaKey: true, shiftKey: false }),
  );
  await act(async () => {});
});

it("shows Filters and Velocity only while the board owns the toolbar", async () => {
  const { store, show } = setup();
  store.dispatch(tabOpened(makeProjectFileTab()));
  show();
  for (const name of ["Filters", "Velocity"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  fireEvent.click(button("Open Kanban board"));
  const filters = button("Filters");
  const velocity = button("Velocity");
  expect(filters).toHaveAttribute("aria-expanded", "false");
  expect(velocity).toHaveAttribute("aria-pressed", "false");
  fireEvent.click(filters);
  expect(filters).toHaveAttribute("aria-expanded", "true");
  expect(screen.getByText("Board filters")).toBeVisible();
  fireEvent.click(velocity);
  expect(screen.getByRole("dialog", { name: "Kanban analytics" })).toBeVisible();
  expect(velocity).toHaveAttribute("aria-pressed", "true");
  fireEvent.click(button("Close Kanban analytics"));
  expect(velocity).toHaveAttribute("aria-pressed", "false");
  await act(async () => {});
});

it("keeps immutable built-ins switchable without offering disk refresh", async () => {
  const { store, show } = setup();
  const tab = makeProjectFileTab({
    kind: "built-in",
    name: "skill.md",
    path: "pivan-bundled://skill.md",
    isReadOnly: true,
  });
  store.dispatch(tabOpened({ ...tab, id: "previous" }));
  store.dispatch(tabMarkdownModeChanged({ tabId: "previous", mode: "source" }));
  store.dispatch(userTabClosed("previous"));
  store.dispatch(tabOpened(tab));
  show();
  expect(button("source")).toHaveClass("active");
  expect(screen.queryByRole("button", { name: "Refresh content" })).toBeNull();
  fireEvent.click(button("preview"));
  expect(button("preview")).toHaveClass("active");
  expect(store.getState().tabs.markdownModeByTabId[tab.id]).toBe("preview");
  expect(store.getState().tabs.byId[tab.id].isReadOnly).toBe(true);
  expect(await screen.findByText("Hello")).toBeVisible();
  fireEvent.click(screen.getByTitle("Find in preview (⌘F)"));
  expect(screen.getByPlaceholderText("Search in preview…")).toBeVisible();
});

it("opens About from its button, native subscription and dev event, and releases the subscription", async () => {
  const { show } = setup();
  const unlisten = vi.fn();
  let finish!: (dispose: () => void) => void;
  native.onShowAbout.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const { unmount } = show();
  const about = button("About Pivan");
  const dialog = () => screen.getByRole("dialog", { name: "Pivan" });
  for (const open of [
    () => fireEvent.click(about),
    () => native.onShowAbout.mock.calls[0][0](),
    () => window.dispatchEvent(new Event("pivan-dev-bridge-open-about")),
  ]) {
    await act(async () => {
      open();
    });
    expect(dialog()).toBeVisible();
    expect(about).toHaveClass("active");
    fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
    expect(about).not.toHaveClass("active");
  }
  unmount();
  await act(async () => finish(unlisten));
  expect(unlisten).toHaveBeenCalledOnce();
});

it("opens and reopens read-only Scheduler from its toolbar", async () => {
  setup().show();
  await screen.findByRole("button", { name: /Keep Mac awake.*Off/, pressed: false });
  native.invoke.mockImplementation(async (command) =>
    command === "get_scheduler_observations" ? [] : undefined,
  );
  const before = native.invoke.mock.calls.length;
  for (const close of ["button", "Escape"]) {
    fireEvent.click(button("Scheduler"));
    const dialog = await screen.findByRole("dialog", { name: "Scheduler" });
    await act(async () => {});
    expect(screen.queryByText("Loading native collection…")).toBeNull();
    if (close === "Escape") fireEvent.keyDown(window, { key: close });
    else fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(dialog).not.toBeInTheDocument();
  }
  expect(native.invoke.mock.calls.slice(before).map(([command]) => command)).toEqual([
    "get_scheduler_observations",
    "get_scheduler_observations",
  ]);
});

it("keeps protected CI unavailable for legacy task totals while Local Check retains its delay", async () => {
  vi.useFakeTimers();
  const { store } = setup(true);
  const state = store.getState();
  const withStatus = createTestStore({
    ...state,
    ciMonitor: {
      ...ciMonitorSlice.getInitialState(),
      workspaceHealth: makeWorkspaceCiMonitorRecord({
        source: "local-harness",
        repository: null,
        state: "failed",
        error: "INDEX audit failed",
      }),
    },
    remoteCiMonitor: {
      ...state.remoteCiMonitor,
      snapshot: {
        ...branchSnapshot([]),
        state: "failed",
        failed: 2,
        changedTasks: 2,
        raw: { items: [{ path: "/ws/epics/E0005-pivan/T1258-scope/kanban.json", failed: 2 }] },
      },
    },
  });
  renderWithProviders(<ConnectedEditor />, { store: withStatus });
  const badge = () => screen.queryByRole("button", { name: /click to open repair session/i });
  expect(badge()).toBeNull();
  const protectedCi = screen.getByRole("status", { name: /Remote CI\./i });
  expect(protectedCi).toHaveTextContent("☁ CI —");
  expect(protectedCi).toHaveAttribute("aria-label", "Remote CI. Protected CI unavailable");
  expect(protectedCi).toHaveAttribute("aria-description", "Protected CI unavailable");
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(badge()).toHaveTextContent("CI !");
  expect(screen.queryByText("CI ✓")).toBeNull();
  const name = "Start local harness Check repair AI session";
  expect(screen.queryByRole("dialog", { name })).toBeNull();
  await act(async () => {
    fireEvent.click(badge()!);
  });
  const dialog = screen.getByRole("dialog", { name });
  expect(shell.value.openPiSession).not.toHaveBeenCalled();
  fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
  expect(dialog).not.toBeInTheDocument();
  expect(shell.value.openPiSession).not.toHaveBeenCalled();
  expect(native.openUrl).not.toHaveBeenCalled();
});

it("updates Remote CI visibility without changing tab or selection state", async () => {
  const { store, show } = setup(true);
  show();
  await act(async () => {});
  const { selection, tabs } = store.getState();
  const status = () => screen.queryByRole("status", { name: /Remote CI\./i });
  expect(status()).toBeNull();
  act(() => store.dispatch(remoteCiMonitorSnapshotReceived(branchSnapshot())));
  openIndicatorDetails(status()!);
  expect(screen.getByRole("dialog")).toHaveTextContent("main · Failed");
  act(() =>
    store.dispatch(
      remoteCiMonitorSnapshotReceived(
        branchSnapshot([protectedBranch({ state: "passed", failures: {} })]),
      ),
    ),
  );
  expect(status()).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(store.getState().selection).toBe(selection);
  expect(store.getState().tabs).toBe(tabs);
  expect(store.getState().remoteCiMonitor.snapshot).not.toBeNull();
});
