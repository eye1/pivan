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
  vi.useRealTimers();
});

it("recalls independent open-session filenames through real Smoke unmounts and Cockpit remounts", async () => {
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
  fireEvent.click(screen.getByRole("button", { name: "Next" }));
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
  expect(screen.getByRole("img")).toHaveAttribute("alt", "a.png");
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
  expect(screen.getByRole("img")).toHaveAttribute("alt", "a.png");
  act(() => {
    store.dispatch(userLiveSessionChanged(2));
  });
  await settle();
  expect(screen.getByRole("img")).toHaveAttribute("alt", "c.png");
  reopened.unmount();
});
