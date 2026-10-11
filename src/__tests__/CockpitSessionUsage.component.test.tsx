import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import {
  sessionUsageReceived,
  sessionConnecting,
  sessionConnected,
} from "../features/session-interaction/state/piRpcSlice";

const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock({ openPiSession: () => "unused" });
});
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => <div>Session fixture dock</div>,
}));
afterEach(cleanup);

it("renders session-owned cache usage only in connected Indicators and preserves adjacent Session", () => {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1", 2: "rpc-2" },
    },
  });
  store.dispatch(taskRemembered({ sessionId: 1, taskPath: null }));
  store.dispatch(taskRemembered({ sessionId: 2, taskPath: null }));
  for (const sid of ["rpc-1", "rpc-2"]) {
    store.dispatch(sessionConnecting(sid));
    store.dispatch(sessionConnected(sid));
  }
  renderWithProviders(<TaskCockpitPane />, { store });
  const receive = (sessionId: string, cacheRead: number) =>
    act(() =>
      store.dispatch(
        sessionUsageReceived({
          sessionId,
          sessionPath: null,
          sessionUsage: { input: 100, cacheRead, cacheWrite: 100 },
        }),
      ),
    );
  receive("rpc-1", 300);
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.getByText("Cache hit rate").parentElement?.textContent).toBe("Cache hit rate60.0%");
  expect(
    screen.getByText("Cache hit rate").parentElement?.previousElementSibling?.textContent,
  ).toMatch(/^Cost/);
  receive("rpc-2", 0);
  expect(screen.getByText("Cache hit rate").parentElement?.textContent).toBe("Cache hit rate60.0%");
  act(() => store.dispatch(userLiveSessionChanged(2)));
  expect(screen.getByText("Cache hit rate").parentElement?.textContent).toBe("Cache hit rate0.0%");
  act(() => store.dispatch(userLiveSessionChanged(1)));
  expect(screen.getByText("Cache hit rate").parentElement?.textContent).toBe("Cache hit rate60.0%");
  receive("rpc-1", 0);
  expect(screen.getByText("Cache hit rate").parentElement?.textContent).toBe("Cache hit rate0.0%");
  fireEvent.click(screen.getByRole("button", { name: /^Session/ }));
  expect(screen.queryByText("Cache hit rate")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.getByText("Cache hit rate").parentElement?.textContent).toBe("Cache hit rate0.0%");
});
