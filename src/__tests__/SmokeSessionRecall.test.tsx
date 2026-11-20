import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { renderWithProviders } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { sessionRemoved, taskRemembered } from "../store/slices/sessionsSlice";
import { listTaskScreenshots, readTaskScreenshot } from "../services/workspace";

vi.mock("../services/workspace", () => ({
  listTaskScreenshots: vi.fn<typeof listTaskScreenshots>(),
  readTaskScreenshot: vi.fn<typeof readTaskScreenshot>(),
}));
const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock({ canOpenPiSession: false });
});
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
// Only the native portal is doubled, not the pane, selectors or Smoke lifecycles.
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => (
    <details data-testid="session-dock">
      <summary>Session</summary>Retained disclosure
    </details>
  ),
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it("shares live Smoke totals across Session and General without hidden bytes or dock remounts", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  vi.mocked(listTaskScreenshots).mockResolvedValue([]);
  vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,proof");
  const task = makeTaskSummary({ id: "T1195", slug: "smoke-counter" });
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([task])));
  store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "rpc-1" }));
  store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
  store.dispatch(userLiveSessionChanged(1));
  renderWithProviders(<TaskCockpitPane />, { store });
  const settle = (ms = 0) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const dock = screen.getByTestId("session-dock");
  await settle();
  // No screenshots yet: the Smoke tab is absent until a listing returns some.
  expect(screen.queryByRole("button", { name: "Smoke" })).toBeNull();
  vi.mocked(listTaskScreenshots).mockResolvedValue(
    ["a.png", "b.png"].map((name) => ({ name, version: "1", size: 10, modifiedMs: 1 })),
  );
  await settle(2000);
  const smoke = screen.getByRole("button", { name: /^Smoke/ });
  expect(smoke.querySelector(".task-cockpit-tab-badge")).toHaveTextContent("2");
  expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("session");
  expect(listTaskScreenshots).toHaveBeenLastCalledWith("/ws", task.path);
  expect(readTaskScreenshot).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  fireEvent.click(smoke);
  await settle();
  fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
  await settle();
  expect(screen.getByText("1 / 2")).toBeTruthy();
  expect(listTaskScreenshots).toHaveBeenCalledTimes(2);
  expect(readTaskScreenshot).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole("button", { name: "Plan" }));
  vi.mocked(listTaskScreenshots).mockResolvedValue([]);
  await settle(2000);
  // The last screenshot is gone, so the tab leaves the rail while Plan stays selected.
  expect(screen.queryByRole("button", { name: /^Smoke/ })).toBeNull();
  expect(readTaskScreenshot).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId("session-dock")).toBe(dock);
  expect(store.getState().uiPrefs.activeCockpitRailPanel).toBe("plan");
});

it("recalls independent open-session filenames through real Smoke unmounts and Cockpit remounts", async () => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.useFakeTimers();
  const task = makeTaskSummary({ id: "T1494", slug: "selection-recall" });
  vi.mocked(listTaskScreenshots).mockResolvedValue(
    ["a.png", "b.png", "c.png"].map((name) => ({ name, version: "1", size: 10, modifiedMs: 1 })),
  );
  vi.mocked(readTaskScreenshot).mockResolvedValue("data:image/png;base64,proof");
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([task])));
  for (const id of [1, 2]) {
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: id, rpcSessionId: `rpc-${id}` }));
    store.dispatch(taskRemembered({ sessionId: id, taskPath: task.path }));
  }
  store.dispatch(userLiveSessionChanged(1));
  const { unmount } = renderWithProviders(<TaskCockpitPane />, { store });
  const settle = () =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  await settle();
  const dock = screen.getByTestId("session-dock");
  dock.setAttribute("open", "");
  fireEvent.click(screen.getByRole("button", { name: /^Smoke/ }));
  await settle();
  expect(screen.queryByRole("img")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Open b.png" }));
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.queryByRole("img")).toBeNull();
  const reads = vi.mocked(readTaskScreenshot).mock.calls.length;
  await act(async () => {
    await vi.advanceTimersByTimeAsync(2000);
  });
  expect(readTaskScreenshot).toHaveBeenCalledTimes(reads);
  fireEvent.click(screen.getByRole("button", { name: /^Smoke/ }));
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");
  expect(screen.getByText("2 / 3")).toBeTruthy();
  expect(screen.getByTestId("session-dock")).toBe(dock);
  expect(dock).toHaveAttribute("open");

  act(() => {
    store.dispatch(userLiveSessionChanged(2));
  });
  await settle();
  expect(screen.getByRole("button", { name: "Open a.png" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Open a.png" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "c.png");
  act(() => {
    store.dispatch(userLiveSessionChanged(1));
  });
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");
  unmount();
  const reopened = renderWithProviders(<TaskCockpitPane />, { store });
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "b.png");

  act(() => {
    store.dispatch(sessionRemoved(1));
    store.dispatch(piRpcSessionUnregistered(1));
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 1, rpcSessionId: "rpc-new" }));
    store.dispatch(taskRemembered({ sessionId: 1, taskPath: task.path }));
    store.dispatch(userLiveSessionChanged(1));
  });
  await settle();
  expect(screen.queryByRole("img")).toBeNull();
  expect(screen.getByRole("button", { name: "Open a.png" })).toBeTruthy();
  act(() => {
    store.dispatch(userLiveSessionChanged(2));
  });
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "c.png");
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  fireEvent.click(screen.getByRole("button", { name: /^Smoke/ }));
  await settle();
  expect(screen.getByRole("button", { name: "Open c.png" })).toBeTruthy();
  expect(store.getState().uiPrefs.smokeScreenshotBySession[2]).toMatchObject({
    name: "c.png",
    presentation: "gallery",
  });
  reopened.unmount();
});
