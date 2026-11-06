import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import {
  responseMeasurementReceived,
  textReceived,
  toolUseStarted,
  toolUseEnded,
  sessionPathUpdated,
} from "../features/session-interaction/state/piRpcSlice";
import {
  measurementFixture,
  partialCoverageCallStatisticsFixture,
} from "./factories/piResponseMeasurement";

const shell = await vi.hoisted(async () => {
  const { createPiSessionShellMock } = await import("./factories/piSessionShellMocks");
  return createPiSessionShellMock();
});
vi.mock("../features/session-launch/hooks/usePiSessionShell", () => ({
  usePiSessionShell: () => shell.value,
}));
vi.mock("../surfaces/PiSessionPanel", () => ({
  PiSessionHarnessDock: () => <div data-testid="session-dock" />,
}));

afterEach(() => vi.useRealTimers());

it("samples timing without throttling accepted facts and wires call/tool completion and identity", () => {
  vi.useFakeTimers();
  vi.setSystemTime(100000);
  const baseline = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...baseline.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    piRpc: {
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: true,
          status: "running",
          activeQuestion: null,
          error: null,
          activityLog: [],
          activeSessionPath: "/saved/a",
          activityRange: {
            sessionId: "a",
            stopMessageId: null,
            complete: true,
            startMs: 90000,
            endMs: 100000,
            activityCount: 2,
          },
          liveResponse: { phase: "streaming", tools: {}, compacting: false },
          responseMeasurement: {
            measurement: measurementFixture({ completed: null }),
            receivedAt: 100000,
          },
          sessionTiming: {
            totals: {
              wait: 0,
              stream: 10000,
              tool: 0,
              idle: 0,
              split: { thinking: 0, text: 10000, arguments: 0 },
            },
            streamSubtype: "text",
            phase: "stream",
            boundaryAt: 100000,
            modelPhase: "stream",
            pendingIdle: null,
          },
        },
      },
    },
  });
  renderWithProviders(<TaskCockpitPane />, { store });
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  const streamValue = () => screen.getByText("Model stream").nextElementSibling?.textContent;
  for (let i = 1; i <= 3; i++) {
    act(() => {
      vi.advanceTimersByTime(1000);
      store.dispatch(textReceived({ sessionId: "rpc-1", delta: "chunk" }));
      store.dispatch(
        responseMeasurementReceived({
          sessionId: "rpc-1",
          measurement: measurementFixture({ sequence: i + 1, completed: null }),
          receivedAt: Date.now(),
        }),
      );
    });
    expect(streamValue()).toBe("10s");
  }
  expect(store.getState().piRpc.sessions["rpc-1"].activityRange?.endMs).toBe(103000);
  expect(store.getState().piRpc.sessions["rpc-1"].responseMeasurement?.measurement.sequence).toBe(
    4,
  );
  fireEvent.focus(screen.getByText("Model stream").parentElement!);
  act(() =>
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "rpc-1",
        measurement: measurementFixture({ sequence: 5 }),
        receivedAt: Date.now(),
      }),
    ),
  );
  expect(streamValue()).toBe("13s");
  expect(screen.getByRole("tooltip")).toHaveTextContent("13s (100.0%)");
  act(() => {
    store.dispatch(toolUseStarted({ sessionId: "rpc-1", id: "one", name: "bash", input: {} }));
    store.dispatch(toolUseStarted({ sessionId: "rpc-1", id: "two", name: "bash", input: {} }));
    vi.advanceTimersByTime(3000);
    store.dispatch(
      toolUseEnded({ sessionId: "rpc-1", toolUseId: "one", content: "ok", isError: false }),
    );
  });
  expect(store.getState().piRpc.sessions["rpc-1"].sessionTiming?.phase).toBe("tool");
  expect(screen.getByText("Tool execute").nextElementSibling?.textContent).toContain("3s");
  expect(screen.getByRole("tooltip")).toHaveTextContent("Model stream · 13s");
  act(() => store.dispatch(sessionPathUpdated({ sessionId: "rpc-1", sessionPath: "/saved/b" })));
  expect(screen.queryByRole("tooltip")).toBeNull();
});

// Moved intact from TaskCockpitPane's size-bounded suite; only the native portal is replaced.
it("forwards session-owned response measurements through the connected General wrappers", () => {
  const baseline = createTestStore().getState();
  const store = createTestStore({
    harness: {
      ...baseline.harness,
      liveCockpitSessionId: 1,
      piRpcSessionIdByCockpitId: { 1: "rpc-1" },
    },
    piRpc: {
      sessions: {
        "rpc-1": {
          sessionId: "rpc-1",
          isConnected: true,
          isRunning: false,
          status: "idle",
          activeQuestion: null,
          error: null,
          activityLog: [],
        },
      },
    },
  });
  renderWithProviders(<TaskCockpitPane />, { store });
  act(() =>
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "rpc-1",
        measurement: measurementFixture({
          phase: "tools",
          callStatistics: partialCoverageCallStatisticsFixture(),
        }),
        receivedAt: Date.now(),
      }),
    ),
  );
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.queryByLabelText("Live AI session status")).toBeNull();
  expect(document.querySelector(".cockpit-general-session-status-row")).toBeNull();
  expect(document.querySelector(".pi-response-measurements")).toBeNull();
  act(() =>
    store.dispatch(
      responseMeasurementReceived({
        sessionId: "foreign",
        measurement: measurementFixture({ phase: "retrying" }),
        receivedAt: Date.now(),
      }),
    ),
  );
  expect(screen.getByLabelText("Session call statistics").textContent).not.toContain("Retrying");
  const statistics = screen.getByLabelText("Session call statistics");
  // Restored text-only summary has no matching runtime token/time population.
  expect(statistics.textContent).toMatch(/Avg first1s.*Output—/);
  expect(statistics.querySelector(".cockpit-call-statistics-storage")).toBeNull();
  expect(statistics.querySelector(".cockpit-call-statistics-metrics")?.textContent).not.toMatch(
    /Saved|Restored|Saving|Ephemeral|Unavailable/,
  );
  expect(statistics.textContent).not.toMatch(/\b2\/[24]\b/);
  expect(
    Array.from(
      statistics.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
      (entry) => entry.textContent,
    ),
  ).toEqual([
    "Cost",
    "Cache hit",
    "Calls",
    "Avg first",
    "Output",
    "Nohup calls",
    "Total",
    "Model wait",
    "Model stream",
    "Tool execute",
    "Operator wait",
    "Unknown",
  ]);
  expect(within(statistics).queryByLabelText("Activity timing")).toBeNull();
  expect(statistics.querySelectorAll(".cockpit-timing")).toHaveLength(1);
  expect(statistics.querySelector("dl > div > dt")?.textContent).toBe("Cost");
  expect(within(statistics).getByText("Calls").parentElement?.textContent).toBe("Calls5");
  expect(statistics.querySelector(".cockpit-call-statistics-metrics")?.textContent).not.toMatch(
    /pending|Retries|Failures|other/,
  );
  expect(
    statistics.querySelector(
      ".cockpit-call-statistics-metrics p:not(:empty), .cockpit-call-statistics-metrics h3",
    ),
  ).toBeNull();
  expect(statistics.querySelector(".cockpit-context-composition h3")).toBeNull();
  expect(
    within(statistics).getByRole("region", { name: "Context composition" }),
  ).toBeInTheDocument();
  expect(statistics.querySelector(".cockpit-context-used")).toBeNull();
  expect(
    within(statistics).getByRole("region", { name: "Context composition" }),
  ).toHaveAccessibleDescription("Unavailable");
  expect(statistics.querySelector(".cockpit-timing-note")?.getAttribute("aria-hidden")).toBe(
    "true",
  );
  expect(statistics.textContent).not.toContain("Last 20 tok/s");
  fireEvent.click(screen.getByRole("button", { name: /^Session/ }));
  fireEvent.click(screen.getByRole("button", { name: "Indicators" }));
  expect(screen.queryByLabelText("Live AI session status")).toBeNull();
  expect(screen.getByLabelText("Session call statistics").textContent).not.toMatch(/\b2\/[24]\b/);
});
