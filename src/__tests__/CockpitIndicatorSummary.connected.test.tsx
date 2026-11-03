import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { responseMeasurementReceived } from "../features/session-interaction/state/piRpcSlice";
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
  expect(statistics.textContent).toMatch(/Avg first1s.*Output14\.3 tok\/s/);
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
    "Idle",
    "Unknown",
  ]);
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
