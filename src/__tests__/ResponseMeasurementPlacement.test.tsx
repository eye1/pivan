import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { PiHarnessStatusBar } from "../features/session-interaction/ui/PiHarnessStatusBar";
import { CockpitCallStatistics } from "../features/cockpit/ui/CockpitCallStatistics";
import type { PiToolExecution } from "../shared/piActivity";
import type { PiResponseObservation } from "../shared/piResponseMeasurement";
import { measurementFixture } from "./factories/piResponseMeasurement";

const metrics = {
  currentModel: "fixture/model",
  currentThinkingLevel: "high",
  contextPct: 42,
  turnCount: 3,
  sessionCost: 0.21,
};
const elapsed = { label: "5s", ms: 5000 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.setSystemTime(100_000);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function surface(
  kind: "Session" | "Indicators",
  measurement?: PiResponseObservation | null,
  execution?: PiToolExecution | null,
) {
  return kind === "Session" ? (
    <PiHarnessStatusBar
      {...metrics}
      status="running"
      isCompacting={false}
      compactionLabel={null}
      elapsed={elapsed}
      measurement={measurement}
      execution={execution}
      onOpenModelPicker={vi.fn()}
      onOpenThinkingPicker={vi.fn()}
    />
  ) : (
    <CockpitCallStatistics
      statistics={measurement?.measurement.callStatistics}
      cost={metrics.sessionCost}
      elapsed={elapsed}
    />
  );
}

describe.each(["Session"] as const)("%s measurement placement", (kind) => {
  it("keeps execution first through empty/Live transitions, tool switches and individual/absent inputs", () => {
    const execution = { toolId: "one", name: "bash", startedAt: 85_000 };
    const observation = {
      measurement: measurementFixture({ phase: "tools" }),
      receivedAt: Date.now(),
    };
    const { rerender } = render(surface(kind, observation, execution));
    const labels = () =>
      Array.from(document.querySelectorAll(".pi-response-measurements summary")).map(
        (node) => node.textContent,
      );
    expect(labels()).toEqual(["Executing 15s"]);
    rerender(
      surface(
        kind,
        {
          ...observation,
          measurement: measurementFixture(),
        },
        execution,
      ),
    );
    expect(labels()).toEqual(["Executing 15s", "Live 36 tok/s", "First 2.0s"]);
    act(() => vi.advanceTimersByTime(1000));
    expect(labels()).toEqual(["Executing 16s", "Live 26 tok/s", "First 2.0s"]);
    rerender(surface(kind, observation, { toolId: "two", name: "read", startedAt: 98_000 }));
    expect(labels()).toEqual(["Executing 3s"]);
    rerender(surface(kind, observation, null));
    expect(labels()).toEqual([]);
    expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
    rerender(surface(kind, null, execution));
    expect(
      screen.getByLabelText("Tool execution timing").querySelector("summary")?.textContent,
    ).toBe("Executing 16s");
    rerender(surface(kind, null, null));
    expect(screen.queryByLabelText("Tool execution timing")).toBeNull();
    expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
  it("shows one execution timer beside left signals without measurements, switches and hides without altering right metrics", () => {
    const { container, rerender } = render(
      surface(kind, null, { toolId: "old", name: "bash", startedAt: Date.now() - 627_000 }),
    );
    const timer = screen.getByText("Executing 627s");
    const primary = container.querySelector(
      kind === "Session" ? ".pi-status-primary" : ".cockpit-general-session-status-primary",
    )!;
    const right = primary.nextElementSibling!;
    const originalRight = right.innerHTML;
    expect(primary.contains(timer)).toBe(true);
    expect(right.contains(timer)).toBe(false);
    rerender(
      surface(
        kind,
        { measurement: measurementFixture({ phase: "tools" }), receivedAt: Date.now() },
        { toolId: "new", name: "read", startedAt: Date.now() - 3000 },
      ),
    );
    expect(screen.getAllByText(/Executing/)).toHaveLength(1);
    expect(screen.getByText("Executing 3s")).toBeTruthy();
    expect(primary.textContent).not.toContain("Tools running");
    expect(screen.queryByText(/^Last /)).toBeNull();
    rerender(surface(kind, null, null));
    expect(screen.queryByText(/Executing/)).toBeNull();
    expect(right.innerHTML).toBe(originalRight);
  });
  it.each([null, Number.NaN, Number.POSITIVE_INFINITY])(
    "omits the tool-phase chip without usable timing (%s) and preserves non-tool signals with execution",
    (startedAt) => {
      const execution = startedAt === null ? null : { toolId: "one", name: "bash", startedAt };
      const { rerender } = render(
        surface(
          kind,
          { measurement: measurementFixture({ phase: "tools" }), receivedAt: Date.now() },
          execution,
        ),
      );
      expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
      expect(document.querySelector(".pi-response-measurements")).toBeNull();
      expect(screen.queryByText("Tools running")).toBeNull();
      expect(screen.queryByText(/Executing/)).toBeNull();
      for (const phase of ["streaming", "retrying", "compacting", "unavailable"] as const) {
        rerender(
          surface(
            kind,
            { measurement: measurementFixture({ phase }), receivedAt: Date.now() },
            { toolId: "one", name: "bash", startedAt: Date.now() - 3000 },
          ),
        );
        expect(screen.getAllByText("Executing 3s")).toHaveLength(1);
        expect(screen.queryByText(/^Last /)).toBeNull();
        expect(screen.queryByText("Tools running")).toBeNull();
        expect(screen.queryByText("Live —")).toBeNull();
        const signal =
          phase === "streaming"
            ? /Live /
            : phase === "retrying"
              ? "Retrying"
              : phase === "compacting"
                ? "Compacting"
                : null;
        if (signal) expect(screen.getByText(signal)).toBeTruthy();
        else expect(screen.getByLabelText("Tool execution timing")).toBeTruthy();
      }
      rerender(surface(kind, null, execution));
      expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
      expect(screen.queryByLabelText("Tool execution timing")).toBeNull();
    },
  );
  it("keeps exactly one complete measurement group after status, outside unchanged right metrics through transitions", () => {
    const { container, rerender } = render(surface(kind));
    expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
    const primary = container.querySelector(
      kind === "Session" ? ".pi-status-primary" : ".cockpit-general-session-status-primary",
    )!;
    const right = container.querySelector(
      kind === "Session" ? ".pi-status-metrics" : ".cockpit-general-session-status-metrics",
    )!;
    const originalRight = right.innerHTML;
    expect(Array.from(right.children).map((node) => node.textContent)).toEqual([
      "fixture/model",
      "Think: high",
      "",
      "⟳3",
      "$0.21",
      "Elapsed 5s",
    ]);
    expect(screen.queryByText("42%")).toBeNull();
    expect(screen.getByRole("progressbar", { name: "Context used" })).toHaveAttribute(
      "title",
      "Context used: 42%",
    );
    for (const phase of [
      "waiting",
      "streaming",
      "tools",
      "retrying",
      "compacting",
      "idle",
      "unavailable",
    ] as const) {
      rerender(
        surface(kind, {
          measurement: measurementFixture({
            phase,
            ...(phase === "waiting" ? { samples: [], firstMs: null, lastMs: null } : {}),
            retryAttempt: phase === "retrying" ? 3 : null,
            rateLimited: phase === "retrying",
          }),
          receivedAt: Date.now(),
        }),
      );
      expect(screen.queryByText(/^Last /)).toBeNull();
      expect(right.innerHTML).toBe(originalRight);
      if (["tools", "idle", "unavailable"].includes(phase)) {
        expect(document.querySelector(".pi-response-measurements")).toBeNull();
        continue;
      }
      const group = screen.getByLabelText("Response delivery measurements");
      expect(container.querySelectorAll(".pi-response-measurements")).toHaveLength(1);
      expect(group.parentElement).toBe(primary);
      expect(primary.firstElementChild?.className).toBe("pi-status-label");
      expect(primary.lastElementChild).toBe(group);
      expect(primary.nextElementSibling).toBe(right);
      expect(right.querySelector(".pi-response-measurements")).toBeNull();
      expect(right.innerHTML).toBe(originalRight);
      expect(group.textContent).not.toContain("Live —");
      expect(group.textContent).not.toContain("Gap");
      if (phase === "streaming") {
        expect(group.textContent).toContain("Live ");
        expect(group.textContent).not.toContain("Last ");
      } else {
        expect(group.textContent).not.toContain("Live ");
        expect(group.textContent).not.toContain("Last ");
      }
      if (phase === "waiting") expect(group.textContent).toContain("Wait 4.5s");
      if (phase === "retrying") expect(group.textContent).toContain("Rate limited");
    }
    rerender(surface(kind, null));
    expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
    expect(right.innerHTML).toBe(originalRight);
  });
});

it("does not transfer an open disclosure to another signal and preserves focus/Escape", () => {
  const observation = { measurement: measurementFixture(), receivedAt: Date.now() };
  const { rerender } = render(surface("Session", observation));
  const live = screen.getByText("Live 36 tok/s");
  live.closest("details")!.open = true;
  rerender(
    surface("Session", {
      ...observation,
      measurement: measurementFixture({ samples: [], firstMs: null }),
    }),
  );
  const wait = screen.getByText("Wait 4.5s");
  expect(wait.closest("details")).not.toHaveAttribute("open");
  wait.focus();
  wait.closest("details")!.open = true;
  fireEvent.keyDown(wait, { key: "Escape" });
  expect(wait.closest("details")).not.toHaveAttribute("open");
  expect(document.activeElement).toBe(wait);
  rerender(
    surface("Session", {
      ...observation,
      measurement: measurementFixture({ samples: [] }),
    }),
  );
  expect(screen.getByText("First 2.0s").closest("details")).not.toHaveAttribute("open");
});

it("removes Indicators live signals while retaining cost and Total", () => {
  const { container } = render(
    surface(
      "Indicators",
      { measurement: measurementFixture(), receivedAt: Date.now() },
      { toolId: "one", name: "bash", startedAt: Date.now() },
    ),
  );
  expect(
    container.querySelectorAll(".cockpit-call-statistics-metrics dt, .cockpit-timing dt"),
  ).toHaveLength(12);
  expect(container.querySelectorAll(".cockpit-context-composition dt")).toHaveLength(1);
  expect(container.querySelector(".cockpit-context-composition dl")?.textContent).toBe(
    "Unavailable—",
  );
  expect(screen.queryByLabelText("Response delivery measurements")).toBeNull();
  expect(screen.queryByText(/Executing/)).toBeNull();
  expect(screen.queryByText("fixture/model")).toBeNull();
  expect(screen.getByText("$0.21")).toBeTruthy();
  expect(screen.getByText("Total").nextElementSibling?.textContent).toBe("5s");
});

it("preserves Session compaction/model-wait precedence and interactive metric buttons", () => {
  const onOpenModelPicker = vi.fn();
  const onOpenSettings = vi.fn();
  const props = {
    ...metrics,
    status: "running",
    waitingForModel: true,
    compactionLabel: "Compacting fixture",
    elapsed,
    onOpenModelPicker,
    onOpenThinkingPicker: onOpenSettings,
  };
  const { rerender } = render(<PiHarnessStatusBar {...props} isCompacting={true} />);
  expect(screen.getByText("Compacting fixture")).toBeTruthy();
  rerender(<PiHarnessStatusBar {...props} isCompacting={false} />);
  expect(screen.getByText("Waiting for model…")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "fixture/model" }));
  fireEvent.click(screen.getByRole("button", { name: "Think: high" }));
  expect(onOpenModelPicker).toHaveBeenCalledOnce();
  expect(onOpenSettings).toHaveBeenCalledOnce();
});
