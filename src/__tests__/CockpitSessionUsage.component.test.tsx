import { afterEach, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, screen } from "@testing-library/react";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { userLiveSessionChanged } from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { measurementFixture } from "./factories/piResponseMeasurement";
import {
  sessionUsageReceived,
  activityLoaded,
  responseMeasurementReceived,
  piRpcSlice,
  sessionCompactionCountReceived,
  sessionUserMessageCountReceived,
  sessionPathUpdated,
  sessionDisconnected,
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
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit60.0%");
  expect(screen.getByText("Cache hit").parentElement?.previousElementSibling?.textContent).toMatch(
    /^Cost/,
  );
  receive("rpc-2", 0);
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit60.0%");
  act(() => store.dispatch(userLiveSessionChanged(2)));
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit0.0%");
  act(() => store.dispatch(userLiveSessionChanged(1)));
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit60.0%");
  receive("rpc-1", 0);
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit0.0%");
  fireEvent.click(screen.getByRole("button", { name: /^Session/ }));
  expect(screen.queryByText("Cache hit")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.getByText("Cache hit").parentElement?.textContent).toBe("Cache hit0.0%");
});

it("keeps the mismatch floor and note slot session-owned across Indicators and Session", () => {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1", 2: "rpc-2" },
    },
  });
  for (const id of [1, 2]) {
    const sessionId = `rpc-${id}`;
    const sessionPath = `/saved-${id}`;
    store.dispatch(taskRemembered({ sessionId: id, taskPath: null }));
    store.dispatch(sessionConnecting(sessionId));
    store.dispatch(sessionConnected(sessionId));
    store.dispatch(
      activityLoaded({
        sessionId,
        sessionPath,
        activityRange: {
          sessionId: `authored-${id}`,
          stopMessageId: null,
          complete: true,
          startMs: 1000000000000,
          endMs: 1000000100000,
          activityCount: 2,
        },
        entries: [
          { type: "status", status: "connected", ts: 1000000000000 },
          { type: "status", status: "idle", ts: 1000000100000 },
        ],
      }),
    );
    store.dispatch(
      responseMeasurementReceived({
        sessionId,
        receivedAt: Date.now(),
        measurement: measurementFixture({ generation: 1, phase: "idle", firstMs: null }),
      }),
    );
    store.dispatch(
      piRpcSlice.actions.recoveryTimingApplied({
        sessionId,
        sessionPath,
        generation: 1,
        totals: { wait: id === 1 ? 160000 : 159999, stream: 0, tool: 0, idle: 0 },
        pendingIdle: null,
      }),
    );
  }
  renderWithProviders(<TaskCockpitPane />, { store });
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  const slot = document.querySelector(".cockpit-timing-note")!;
  expect(slot.textContent).toContain("1m 00s (60.0%)");
  act(() => store.dispatch(userLiveSessionChanged(2)));
  expect(document.querySelector(".cockpit-timing-note")).toBe(slot);
  expect(slot.textContent).toBe(""); // 59,999ms is still below the raw floor.
  fireEvent.click(screen.getByRole("button", { name: /^Session/ }));
  expect(screen.getByText("Session fixture dock")).toBeTruthy();
  expect(document.querySelector(".cockpit-timing-note")).toBeNull();
  act(() => store.dispatch(userLiveSessionChanged(1)));
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(document.querySelector(".cockpit-timing-note")?.textContent).toContain("1m 00s (60.0%)");
});

it("projects saved counts across selected sessions, reopen and Indicators remount without changing Session", () => {
  const defaults = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...defaults.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1", 2: "rpc-2" },
    },
  });
  for (const id of [1, 2]) {
    store.dispatch(taskRemembered({ sessionId: id, taskPath: null }));
    store.dispatch(sessionConnecting(`rpc-${id}`));
    store.dispatch(sessionConnected(`rpc-${id}`));
    store.dispatch(sessionPathUpdated({ sessionId: `rpc-${id}`, sessionPath: `/saved-${id}` }));
  }
  renderWithProviders(<TaskCockpitPane />, { store });
  const receive = (id: number, count: number | null) =>
    act(() => {
      store.dispatch(
        sessionCompactionCountReceived({
          sessionId: `rpc-${id}`,
          sessionPath: `/saved-${id}`,
          sessionCompactionCount: count,
        }),
      );
      store.dispatch(
        sessionUserMessageCountReceived({
          sessionId: `rpc-${id}`,
          sessionPath: `/saved-${id}`,
          sessionUserMessageCount: count === null ? null : count + 1,
        }),
      );
    });
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.queryByText("Compactions")).toBeNull();
  receive(1, 0);
  expect(screen.queryByText("Compactions")).toBeNull();
  expect(screen.queryByText("Operator messages")).toBeNull();
  receive(1, 1);
  expect(screen.getByText("Compactions").parentElement?.textContent).toBe("Compactions1");
  receive(2, 12);
  expect(screen.getByText("Compactions").parentElement?.textContent).toBe("Compactions1");
  expect(screen.getByText("Operator messages").parentElement?.textContent).toBe(
    "Operator messages1",
  );
  act(() => store.dispatch(userLiveSessionChanged(2)));
  expect(screen.getByText("Compactions").parentElement?.textContent).toBe("Compactions12");
  expect(screen.getByText("Operator messages").parentElement?.textContent).toBe(
    "Operator messages12",
  );
  fireEvent.click(screen.getByRole("button", { name: /^Session/ }));
  expect(screen.queryByText("Compactions")).toBeNull();
  expect(screen.queryByText("Operator messages")).toBeNull();
  expect(screen.getByText("Session fixture dock")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.getByText("Compactions").parentElement?.textContent).toBe("Compactions12");
  act(() => store.dispatch(sessionDisconnected("rpc-2")));
  expect(screen.queryByText("Compactions")).toBeNull();
  expect(screen.queryByText("Operator messages")).toBeNull();
  act(() => {
    store.dispatch(sessionConnecting("rpc-2"));
    store.dispatch(sessionConnected("rpc-2"));
  });
  receive(2, 12);
  expect(screen.getByText("Compactions").parentElement?.textContent).toBe("Compactions12");
  expect(screen.getByText("Operator messages").parentElement?.textContent).toBe(
    "Operator messages12",
  );
});
