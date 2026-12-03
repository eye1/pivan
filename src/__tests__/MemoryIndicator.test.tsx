import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openIndicatorDetails } from "./test-utils";
import { MemoryIndicator } from "../features/preferences/ui/MemoryIndicator";
import { MemoryHistoryChart } from "../features/preferences/ui/MemoryHistoryChart";
import {
  acceptMemoryAttempt,
  emptyMemoryDisplayState,
  selectMemoryDisplay,
} from "../shared/diagnostics/memoryDisplay";
import { MEMORY_TREND_CONSTANTS } from "../shared/diagnostics/memoryTrend";
import type { MemorySnapshot } from "../services/workspace";
import { footprintBucket, memorySnapshot as snapshot, piMemory } from "./factories/memorySnapshot";
import {
  chartInstances,
  chartLatest,
  chartPoints,
  chartReloadLines,
  liveChartCount,
  resetMemoryChartMock,
  setOptionCalls,
} from "./factories/memoryChartMock";

vi.mock("echarts/core", async () => (await import("./factories/memoryChartMock")).echartsCoreMock);

const { mockGetMemorySnapshot } = vi.hoisted(() => ({ mockGetMemorySnapshot: vi.fn() }));
vi.mock("../services/workspace", () => ({ getMemorySnapshot: mockGetMemorySnapshot }));
const unavailable = (overrides: Partial<MemorySnapshot> = {}) =>
  snapshot({
    footprintStatus: "unavailable",
    primaryFootprintStatus: "unavailable",
    attributionStatus: "unavailable",
    footprintError: "incomplete footprint",
    primaryFootprintError: "incomplete footprint",
    appFootprintKb: null,
    footprintTotalKb: null,
    webContentFootprint: footprintBucket(0, 0),
    sampleId: null,
    measuredAtMs: null,
    ...overrides,
  });
const indicator = () => document.querySelector(".memory-indicator") as HTMLElement;
function details() {
  openIndicatorDetails(indicator());
  return screen.getByRole("dialog");
}
async function expectCompactDetails() {
  const tooltip = details();
  const removedFields =
    /Measured at|Footprint trend:|No valid previous measurement|No current footprint trend|growth signal disabled|\d{4}-\d{2}-\d{2}T/i;
  expect(tooltip).not.toHaveTextContent(removedFields);
  expect(tooltip.querySelectorAll(".memory-details-caption")).toHaveLength(1);
  const caption = tooltip.querySelector(".memory-details-caption")!.textContent;
  const values = [...tooltip.querySelectorAll(".memory-metric")].map(
    (metric) =>
      `${metric.querySelector(".memory-metric-label")!.textContent} ${metric.querySelector(".memory-metric-value")!.textContent}`,
  );
  expect(tooltip.querySelectorAll(".memory-metric")).toHaveLength(3);
  expect(values.map((value) => value.split(" ")[0])).toEqual(["Backend", "Frontend", "CLI"]);
  const qualification = tooltip.querySelector(
    ".memory-metric--cli .memory-metric-qualification",
  )!.textContent;
  expect(qualification).not.toMatch(/measured .* ago/i);
  values[2] += ` · ${qualification}`;
  const expected = [caption, ...values].join("\n");
  expect(expected.split("\n")).toHaveLength(4);
  fireEvent.click(screen.getByRole("button", { name: /Copy values|Copied/ }));
  await act(async () => {});
  expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith(expected);
  expect(indicator()).toHaveAttribute(
    "aria-label",
    `Memory ${indicator().firstChild!.textContent}. ${expected}`,
  );
  expect(indicator().getAttribute("aria-label")).not.toMatch(removedFields);
}
async function advance(ms = 60_000) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

describe("MemoryIndicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    vi.setSystemTime(new Date("2026-07-10T12:00:00Z"));
    mockGetMemorySnapshot.mockReset();
    resetMemoryChartMock();
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.mocked(document.hasFocus).mockRestore();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });
  it("freezes presentation on blur, catches up on focus, and continues native collection", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveAccessibleName(/measured 0s ago/);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("blur")));
    expect(vi.getTimerCount()).toBe(1);
    await advance(5000);
    expect(indicator()).toHaveAccessibleName(/measured 0s ago/);
    vi.mocked(document.hasFocus).mockReturnValue(true);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(indicator()).toHaveAccessibleName(/measured 5s ago/);
    vi.mocked(document.hasFocus).mockReturnValue(false);
    act(() => window.dispatchEvent(new Event("blur")));
    await advance(MEMORY_TREND_CONSTANTS.pollMs - 5000);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("opens directly from the native memory button and returns focus without a separate icon", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    const view = render(<MemoryIndicator />);
    await act(async () => {});
    const button = indicator();
    expect(button.tagName).toBe("BUTTON");
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveAttribute("aria-haspopup", "dialog");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(view.container.querySelector(".status-details-toggle")).toBeNull();
    expect(button.querySelector("button")).toBeNull();
    act(() => button.focus());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(button).toHaveFocus();
    fireEvent.click(button);
    expect(screen.getByRole("dialog", { name: "Memory details" })).toHaveAttribute(
      "aria-modal",
      "true",
    );
    expect(screen.getByRole("button", { name: "Close memory details" })).toHaveFocus();
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("img", { name: /Physical footprint history/ })).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole("button", { name: "Copy values" }), { key: "Escape" });
    expect(button).toHaveFocus();
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button);
    fireEvent.click(screen.getByRole("button", { name: "Close memory details" }));
    expect(button).toHaveFocus();
    fireEvent.click(button);
    fireEvent.click(document.querySelector(".memory-details-backdrop")!);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(button);
    view.rerender(<MemoryIndicator visible={false} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    view.rerender(<MemoryIndicator />);
    expect(indicator()).toHaveAttribute("aria-expanded", "false");
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
  });

  it("accepts legacy CLI data and labels skips in copy and ARIA without changing the primary total or chart", async () => {
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(snapshot({ piMemory: piMemory() })),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "CLI processes320Mnot included in total",
    );
    const firstLatest = (details(), chartLatest()![1]);
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(snapshot({ piMemory: piMemory({ totalKb: 900 * 1024, skippedCount: 3 }) })),
    );
    await advance();
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(chartLatest()![1]).toBe(firstLatest);
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "CLI processes900Mnot included in total · 3 skipped",
    );
    await expectCompactDetails();
    fireEvent.keyDown(indicator(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("admits independent Pi freshness on primary cache replay and primary failure", async () => {
    const cached = snapshot({ piMemory: piMemory({ measuredAtMs: Date.now() - 20_000 }) });
    mockGetMemorySnapshot
      .mockResolvedValueOnce(cached)
      .mockImplementationOnce(() =>
        Promise.resolve({ ...cached, piMemory: piMemory({ totalKb: 640 * 1024 }) }),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(unavailable({ piMemory: piMemory({ totalKb: 960 * 1024 }) })),
      );
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(details().querySelector(".memory-details-caption")).toHaveTextContent("measured 0s ago");
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "CLI processes320Mnot included in total",
    );
    await expectCompactDetails();
    await advance();
    expect(details()).toHaveTextContent("Physical footprint — measured 1m 0s ago");
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "640Mnot included in total",
    );
    expect(chartPoints()).toHaveLength(1);
    await advance();
    expect(indicator()).toHaveTextContent("96Mstale");
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "960Mnot included in total",
    );
    expect(chartPoints()).toEqual([]);
    expect(chartLatest()).toBeUndefined();
    await expectCompactDetails();
  });

  it.each([
    undefined,
    piMemory({ status: "unavailable", totalKb: null }),
    piMemory({ totalKb: -1 }),
    piMemory({ totalKb: Number.NaN }),
    piMemory({ processCount: 129 }),
    piMemory({ processCount: 0 }),
    piMemory({ skippedCount: -1 }),
    piMemory({ skippedCount: 1.5 }),
    piMemory({ skippedCount: 257 }),
    piMemory({ measuredAtMs: null }),
    piMemory({ measuredAtMs: Number.POSITIVE_INFINITY }),
    piMemory({ appIdentity: "foreign" }),
  ])(
    "projects absent or invalid secondary data as unavailable without affecting primary",
    async (pi) => {
      mockGetMemorySnapshot.mockResolvedValue(snapshot({ piMemory: pi }));
      render(<MemoryIndicator />);
      await act(async () => {});
      expect(indicator()).toHaveTextContent(/^96M$/);
      expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
        "CLI processesunavailablenot included in total",
      );
      await expectCompactDetails();
    },
  );

  it.each([
    ["process-limit", "too many processes"],
    ["process-table", "process list unreadable"],
    ["app-identity", "app identity not verified"],
    ["overflow", "value too large"],
  ] as const)("shows the %s reason in details, copy and ARIA", async (reason, copy) => {
    mockGetMemorySnapshot.mockResolvedValue(
      snapshot({
        piMemory: piMemory({
          status: "unavailable",
          reason,
          totalKb: null,
          processCount: 0,
          measuredAtMs: null,
          appIdentity: null,
        }),
      }),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      `CLI processesunavailable${copy} · not included in total`,
    );
    await expectCompactDetails();
  });

  it("qualifies all-skipped zero, unlike verified empty zero", async () => {
    mockGetMemorySnapshot.mockResolvedValue(
      snapshot({ piMemory: piMemory({ totalKb: 0, processCount: 0, skippedCount: 2 }) }),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "CLI processes0Mnot included in total · 2 skipped",
    );
    await expectCompactDetails();
  });

  it("labels verified empty zero and the conditional Pi-only scope truthfully", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(
        snapshot({ piMemory: piMemory({ totalKb: 0, processCount: 0, skippedCount: 0 }) }),
      )
      .mockImplementationOnce(() =>
        Promise.resolve(snapshot({ piMemory: piMemory({ scope: "pi-only" }) })),
      );
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "CLI processes0Mnot included in total",
    );
    expect(details().querySelector(".memory-metric--cli")).not.toHaveTextContent("skipped");
    await advance();
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent("CLI processes320M");
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "not included in total; tools excluded",
    );
    await expectCompactDetails();
  });

  it("retains independent pending warnings while hidden, clears on rejection/identity reset and recovers", async () => {
    let reject!: (reason: Error) => void;
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot({ piMemory: piMemory() }))
      .mockReturnValueOnce(
        new Promise<MemorySnapshot>((_, fail) => {
          reject = fail;
        }),
      )
      .mockImplementationOnce(() => Promise.resolve(snapshot({ piMemory: piMemory() })))
      .mockImplementationOnce(() => Promise.resolve(unavailable({ appIdentity: "new:birth" })));
    const mounted = render(<MemoryIndicator />);
    await act(async () => {});
    await advance();
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "320M; collection pendingnot included in total",
    );
    mounted.rerender(<MemoryIndicator visible={false} />);
    await advance(120_000);
    mounted.rerender(<MemoryIndicator />);
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "320M; collection pendingnot included in total",
    );
    await act(async () => reject(new Error("offline")));
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      /^CLI processesunavailablenot included in total$/,
    );
    await expectCompactDetails();
    await advance();
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "320Mnot included in total",
    );
    await advance();
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent("unavailable");
    await expectCompactDetails();
  });

  it("marks an aged independent Pi observation stale without displaying its age", async () => {
    mockGetMemorySnapshot.mockResolvedValue(
      snapshot({ piMemory: piMemory({ measuredAtMs: Date.now() - 61_000 }) }),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(details().querySelector(".memory-details-caption")).toHaveTextContent("measured 0s ago");
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent(
      "CLI processes320M; stalenot included in total",
    );
    await expectCompactDetails();
  });

  it("rejects older/future Pi observations and retires unmounted responses without new polls", async () => {
    const now = Date.now();
    const good = snapshot({ piMemory: piMemory({ measuredAtMs: now }) });
    const state = acceptMemoryAttempt(emptyMemoryDisplayState(), good, now);
    for (const time of [now - 1, now + 1501]) {
      expect(
        acceptMemoryAttempt(state, { ...good, piMemory: piMemory({ measuredAtMs: time }) }, now)
          .piMemory,
      ).toBeNull();
    }
    let resolve!: (value: MemorySnapshot) => void;
    mockGetMemorySnapshot.mockReturnValue(
      new Promise<MemorySnapshot>((done) => {
        resolve = done;
      }),
    );
    const mounted = render(<MemoryIndicator />);
    expect(details().querySelector(".memory-metric--cli")).toHaveTextContent("loading");
    mounted.unmount();
    await act(async () => resolve(good));
    await advance(180_000);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("collects from hidden startup and retains fresh hidden samples without storage writes or extra polls", async () => {
    const write = vi.spyOn(Storage.prototype, "setItem");
    mockGetMemorySnapshot.mockImplementation(() => Promise.resolve(snapshot()));
    const mounted = render(<MemoryIndicator visible={false} />);
    await act(async () => {});
    expect(mounted.container).toBeEmptyDOMElement();
    await advance();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    mounted.rerender(<MemoryIndicator visible />);
    expect(indicator()).toHaveTextContent(/^96M$/);
    details();
    expect(chartPoints()).toHaveLength(2);
    mounted.rerender(<MemoryIndicator visible={false} />);
    expect(mounted.container).toBeEmptyDOMElement();
    expect(screen.queryByRole("dialog")).toBeNull();
    mounted.rerender(<MemoryIndicator visible />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("button", { name: /^Memory 96M/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    expect(write).not.toHaveBeenCalled();
    write.mockRestore();
  });

  it.each(["success", "failure"])(
    "does not cancel or duplicate a pending %s when repeatedly toggled",
    async (outcome) => {
      let resolve!: (value: MemorySnapshot) => void;
      let reject!: (error: Error) => void;
      mockGetMemorySnapshot.mockResolvedValueOnce(snapshot()).mockReturnValueOnce(
        new Promise<MemorySnapshot>((done, fail) => {
          resolve = done;
          reject = fail;
        }),
      );
      const mounted = render(<MemoryIndicator />);
      await act(async () => {});
      details();
      await advance();
      for (let i = 0; i < 3; i++) {
        mounted.rerender(<MemoryIndicator visible={false} />);
        expect(mounted.container).toBeEmptyDOMElement();
        mounted.rerender(<MemoryIndicator visible />);
        expect(screen.queryByRole("dialog")).toBeNull();
        expect(indicator()).toHaveTextContent("96Mstale");
      }
      mounted.rerender(<MemoryIndicator visible={false} />);
      await advance(120_000);
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
      await act(async () => {
        if (outcome === "success") resolve(snapshot({ appFootprintKb: 64 * 1024 }));
        else reject(new Error("offline"));
      });
      mounted.rerender(<MemoryIndicator visible />);
      expect(indicator()).toHaveTextContent(outcome === "success" ? /^128M$/ : /96Mstale/);
      details();
      expect(chartPoints().length > 1).toBe(outcome === "success");
      await advance(59_999);
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
      await advance(1);
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(3);
    },
  );

  it("never opens on hover/focus and persists through pointer departure, focus travel and live updates", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    fireEvent.mouseEnter(indicator());
    await advance(999);
    expect(screen.queryByRole("dialog")).toBeNull();
    await advance(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => indicator().focus());
    await advance(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
    openIndicatorDetails(indicator());
    const dialog = screen.getByRole("dialog");
    fireEvent.mouseLeave(indicator());
    fireEvent.mouseLeave(dialog);
    act(() => screen.getByRole("button", { name: "Copy values" }).focus());
    fireEvent.click(dialog);
    await advance(60_000);
    expect(screen.getByRole("dialog")).toBe(dialog);
    expect(screen.getByRole("button", { name: "Copy values" })).toHaveFocus();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(indicator()).toHaveFocus();
    await advance(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("contains Tab traversal and restores the connected opener without reopening", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    details();
    const close = screen.getByRole("button", { name: "Close memory details" });
    const copy = screen.getByRole("button", { name: "Copy values" });
    expect(close).toHaveFocus();
    act(() => indicator().focus());
    expect(close).toHaveFocus();
    fireEvent.keyDown(close, { key: "Tab", shiftKey: true });
    expect(copy).toHaveFocus();
    fireEvent.keyDown(copy, { key: "Tab" });
    expect(close).toHaveFocus();
    fireEvent.click(close);
    expect(indicator()).toHaveFocus();
    await advance(2000);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
  });

  it("keeps successful Copy feedback inside the same modal and resets on timeout and reopen", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    const dialog = details();
    fireEvent.click(screen.getByRole("button", { name: "Copy values" }));
    await act(async () => {});
    expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toBe(dialog);
    await advance(1600);
    expect(screen.getByRole("button", { name: "Copy values" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close memory details" }));
    details();
    expect(screen.getByRole("button", { name: "Copy values" })).toBeInTheDocument();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
  });

  it.each(["missing", "rejected"])(
    "reports %s clipboard failure without dismissing",
    async (mode) => {
      mockGetMemorySnapshot.mockResolvedValue(snapshot());
      Object.defineProperty(navigator, "clipboard", {
        value:
          mode === "missing"
            ? undefined
            : { writeText: vi.fn().mockRejectedValue(new Error("denied")) },
        configurable: true,
      });
      render(<MemoryIndicator />);
      await act(async () => {});
      const dialog = details();
      fireEvent.click(screen.getByRole("button", { name: "Copy values" }));
      await act(async () => {});
      expect(screen.getByRole("button", { name: "Copy failed" })).toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBe(dialog);
      await advance(1600);
      expect(screen.getByRole("button", { name: "Copy values" })).toBeInTheDocument();
    },
  );

  it.each(["hide", "unmount"])(
    "retires a pending copy on %s without restoring a removed opener",
    async (mode) => {
      let resolve!: () => void;
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: vi.fn(
            () =>
              new Promise<void>((done) => {
                resolve = done;
              }),
          ),
        },
        configurable: true,
      });
      mockGetMemorySnapshot.mockResolvedValue(snapshot());
      const view = render(<MemoryIndicator />);
      await act(async () => {});
      details();
      const focus = vi.spyOn(indicator(), "focus");
      fireEvent.click(screen.getByRole("button", { name: "Copy values" }));
      if (mode === "hide") view.rerender(<MemoryIndicator visible={false} />);
      else view.unmount();
      await act(async () => resolve());
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(focus).not.toHaveBeenCalled();
      if (mode === "hide") {
        view.rerender(<MemoryIndicator />);
        details();
        expect(screen.getByRole("button", { name: "Copy values" })).toBeInTheDocument();
      }
      view.unmount();
      await advance(0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("loads then shows verified footprint with same-sample breakdown and provenance", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    expect(indicator()).toHaveTextContent("—");
    expect(indicator()).toHaveAttribute("data-memory-state", "loading");
    await act(async () => {});
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(indicator().querySelector("svg")).toBeNull();
    const tooltip = details();
    expect(tooltip).toHaveTextContent("Backend32MFrontend64M");
    expect(tooltip).toHaveTextContent("Physical footprint");
    expect(tooltip).toHaveTextContent("measured 0s ago");
    expect(chartLatest()).toBeDefined();
    expect(chartPoints()).toHaveLength(1);
    await expectCompactDetails();
  });
  it("keeps initial loading details compact across visual, copy and accessible text", async () => {
    mockGetMemorySnapshot.mockReturnValue(new Promise(() => {}));
    render(<MemoryIndicator />);
    expect(details()).toHaveTextContent("Loading memory snapshot");
    expect(details()).toHaveTextContent("Backend—Frontend—");
    await expectCompactDetails();
  });
  it.each(["timeout", "parse_failed", "unavailable", "not_macos", "partial"])(
    "shows unknown without prior success for %s, never legacy resident values",
    async (status) => {
      mockGetMemorySnapshot.mockResolvedValue({
        ...unavailable({ primaryFootprintStatus: status }),
        appRssKb: 9000000,
        webContentTotalRssKb: 9000000,
      });
      render(<MemoryIndicator />);
      await act(async () => {});
      expect(indicator()).toHaveTextContent(/^\?$/);
      expect(indicator()).toHaveAttribute("data-memory-state", "unknown");
      expect(details()).toHaveTextContent("Backend—Frontend—");
      expect(indicator().getAttribute("aria-label")).not.toMatch(/rss/i);
      expect(details()).toHaveTextContent("Memory unknown; incomplete footprint.");
      await expectCompactDetails();
    },
  );
  it.each(["rejection", "partial"])(
    "retains stale footprint, increasing age and suppressed graph after %s and through a pending request",
    async (failure) => {
      mockGetMemorySnapshot.mockResolvedValueOnce(snapshot());
      if (failure === "rejection")
        mockGetMemorySnapshot.mockRejectedValueOnce(new Error("offline"));
      else mockGetMemorySnapshot.mockResolvedValueOnce(unavailable());
      let resolve!: (value: MemorySnapshot) => void;
      mockGetMemorySnapshot.mockReturnValueOnce(
        new Promise<MemorySnapshot>((done) => {
          resolve = done;
        }),
      );
      render(<MemoryIndicator />);
      await act(async () => {});
      details();
      await advance();
      expect(indicator()).toHaveTextContent("96Mstale 1m 0s");
      expect(indicator()).toHaveClass("memory-indicator--stale");
      expect(screen.getByRole("dialog")).toHaveTextContent("Backend32MFrontend64M");
      expect(chartPoints()).toEqual([]);
      expect(screen.getByRole("dialog")).toHaveTextContent("Stale physical footprint");
      await expectCompactDetails();
      await advance(65_000);
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(3);
      expect(indicator()).toHaveTextContent("stale 2m 5s");
      expect(indicator()).toHaveAttribute("aria-label", expect.stringContaining("2m 5s"));
      await expectCompactDetails();
      await act(async () => resolve(snapshot({ appFootprintKb: 64 * 1024 })));
      expect(indicator()).toHaveTextContent(/^128M$/);
      expect(indicator()).not.toHaveClass("memory-indicator--stale");
      await expectCompactDetails();
    },
  );
  it("retains the pending warning and age without the removed fields after a good sample", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockReturnValueOnce(new Promise(() => {}));
    render(<MemoryIndicator />);
    await act(async () => {});
    await advance();
    expect(indicator()).toHaveTextContent("96Mstale 1m 0s");
    expect(details()).toHaveTextContent("measured 1m 0s ago; collection pending.");
    details();
    expect(chartPoints()).toEqual([]);
    await expectCompactDetails();
  });
  it("clears retained measurement on app birth-identity change, including failed new app samples", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(unavailable({ appIdentity: "1234:reused" }));
    render(<MemoryIndicator />);
    await act(async () => {});
    await advance();
    expect(indicator()).toHaveTextContent(/^\?$/);
  });
  it("does not turn cache replays into trend points or a new measurement time", async () => {
    const cached = snapshot();
    mockGetMemorySnapshot.mockResolvedValue(cached);
    render(<MemoryIndicator />);
    await act(async () => {});
    details();
    await advance();
    expect(chartPoints().length).toBeLessThan(2);
    expect(screen.getByRole("dialog")).toHaveTextContent("measured 1m 0s ago");
    await advance();
    expect(indicator()).toHaveClass("memory-indicator--stale");
  });
  it("rejects out-of-order samples without changing values or graph history", async () => {
    const first = snapshot();
    mockGetMemorySnapshot.mockResolvedValueOnce(first).mockResolvedValueOnce(
      snapshot({
        appFootprintKb: 900 * 1024,
        sampleId: "older-sample",
        measuredAtMs: first.measuredAtMs! - 60_000,
      }),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    details();
    await advance();
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(indicator()).toHaveAttribute("data-memory-state", "neutral");
    expect(details()).toHaveTextContent("Backend32MFrontend64M");
    expect(details()).toHaveTextContent("measured 1m 0s ago");
    details();
    expect(chartPoints()).toHaveLength(1);
  });
  it.each([
    { history: "stable", values: [500, 500, 500, 500, 500, 500] },
    { history: "falling", values: [850, 780, 710, 640, 570, 500] },
    { history: "isolated spike", values: [500, 500, 780, 501, 500, 502] },
    { history: "formerly amber growth", values: [500, 540, 580, 620] },
    { history: "formerly red growth", values: [500, 570, 640, 710, 780, 850] },
  ])(
    "keeps $history neutral while preserving fresh values and graph points",
    async ({ values }) => {
      let i = 0;
      mockGetMemorySnapshot.mockImplementation(() =>
        Promise.resolve(
          snapshot({
            appFootprintKb: values[i++] * 1024,
            webContentCount: 0,
            webContentFootprint: footprintBucket(0, 0),
            diagnosticFootprintStatus: "unavailable",
          }),
        ),
      );
      render(<MemoryIndicator />);
      await act(async () => {});
      for (let n = 0; n < values.length; n++) {
        if (n > 0) await advance();
        expect(indicator()).toHaveAttribute("data-memory-state", "neutral");
        expect(indicator()).toHaveAttribute("class", "memory-indicator memory-indicator--neutral");
        expect(indicator()).toHaveTextContent(`${values[n]}M`);
        details();
        expect(details().querySelector(".memory-history-chart")).not.toBeNull();
        expect(chartLatest()![1]).toBe(values[n]);
        expect(chartPoints()).toHaveLength(n + 1);
      }
      await expectCompactDetails();
    },
  );
  it("hydrates repeated documents from native history and markers, and starts a fresh native run empty", async () => {
    const now = Date.now();
    const retained = {
      appIdentity: snapshot().appIdentity!,
      revision: 5,
      samples: [
        { sampleId: "before-reset", valueKb: 80 * 1024, collectedAtMs: now - 120_000 },
        { sampleId: "before-second-reset", valueKb: 90 * 1024, collectedAtMs: now - 60_000 },
      ],
      reloads: [
        { sequence: 1, atMs: now - 90_000 },
        { sequence: 2, atMs: now - 30_000 },
      ],
    };
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(snapshot({ history: retained })),
    );
    for (let document = 0; document < 2; document++) {
      const mounted = render(<MemoryIndicator visible={false} />);
      await act(async () => {});
      mounted.rerender(<MemoryIndicator />);
      details();
      expect(chartPoints()).toHaveLength(3);
      expect(chartReloadLines()).toHaveLength(2);
      expect(screen.getByRole("img")).toHaveAccessibleName(/UI reload/);
      mounted.unmount();
    }
    mockGetMemorySnapshot.mockResolvedValue(
      snapshot({
        appIdentity: "fresh-native",
        history: { ...retained, appIdentity: "fresh-native", samples: [], reloads: [] },
      }),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    details();
    expect(chartPoints()).toHaveLength(1);
    expect(chartReloadLines()).toEqual([]);
  });

  it("redraws a same-total changed split without creating a new chart", () => {
    const sample = { valueKb: 102400, backendKb: 20480, frontendKb: 81920, collectedAtMs: 100000 };
    const view = render(<MemoryHistoryChart samples={[sample]} reloads={[]} now={100000} />);
    const calls = setOptionCalls();
    view.rerender(
      <MemoryHistoryChart
        samples={[{ ...sample, backendKb: 30720, frontendKb: 71680 }]}
        reloads={[]}
        now={100001}
      />,
    );
    expect(setOptionCalls()).toBe(calls + 1);
    expect(chartInstances()).toHaveLength(1);
    expect(chartPoints()[0]).toEqual([100000, 30]);
  });

  it("creates one chart per open dialog, redraws only on new data or a new minute, and disposes it", async () => {
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(snapshot({ measuredAtMs: Date.now() })),
    );
    const mounted = render(<MemoryIndicator />);
    await act(async () => {});
    expect(chartInstances()).toHaveLength(0);
    details();
    expect(chartInstances()).toHaveLength(1);
    expect(liveChartCount()).toBe(1);
    const chartElement = screen.getByRole("img", { name: /Physical footprint history/ });
    expect(chartElement).toHaveClass("memory-history-chart");
    const initial = setOptionCalls();
    expect(initial).toBeGreaterThan(0);
    await advance(5_000);
    expect(setOptionCalls()).toBe(initial);
    await advance(60_000);
    expect(chartInstances()).toHaveLength(1);
    expect(chartPoints()).toHaveLength(2);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole("button", { name: "Close memory details" }));
    expect(liveChartCount()).toBe(0);
    details();
    expect(chartInstances()).toHaveLength(2);
    expect(liveChartCount()).toBe(1);
    mounted.rerender(<MemoryIndicator visible={false} />);
    expect(liveChartCount()).toBe(0);
    mounted.rerender(<MemoryIndicator />);
    details();
    expect(liveChartCount()).toBe(1);
    mounted.unmount();
    expect(liveChartCount()).toBe(0);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
  });

  it("names reload markers in the accessible description of the chart", async () => {
    const now = Date.now();
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(
        snapshot({
          history: {
            appIdentity: snapshot().appIdentity!,
            revision: 1,
            samples: [{ sampleId: "a", valueKb: 80 * 1024, collectedAtMs: now - 120_000 }],
            reloads: [{ sequence: 7, atMs: now - 60_000 }],
          },
        }),
      ),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    details();
    expect(screen.getByRole("img")).toHaveAccessibleName(/UI reload 7 — /);
    expect(chartReloadLines()).toEqual([{ xAxis: now - 60_000 }]);
  });

  it("hydrates 361 six-hour samples and prunes samples and reloads just beyond the cutoff", () => {
    const now = Date.now();
    const history = {
      appIdentity: snapshot().appIdentity,
      revision: 1,
      samples: Array.from({ length: 361 }, (_, index) => ({
        sampleId: `retained-${index}`,
        valueKb: 1024,
        collectedAtMs: now - 21_600_000 + index * 60_000,
      })),
      reloads: [{ sequence: 1, atMs: now - 21_600_000 }],
    };
    const cut = unavailable({ history });
    const hydrated = acceptMemoryAttempt(emptyMemoryDisplayState(), cut, now);
    expect(hydrated.trend.samples).toHaveLength(361);
    expect(hydrated.reloads).toHaveLength(1);
    expect(hydrated.lastGood).toBeNull();
    const expired = acceptMemoryAttempt(hydrated, null, now + 1);
    expect(expired.trend.samples).toHaveLength(360);
    expect(expired.reloads).toEqual([]);
    const oversized = acceptMemoryAttempt(
      emptyMemoryDisplayState(),
      unavailable({
        history: {
          ...history,
          samples: [
            { sampleId: "extra", valueKb: 1024, collectedAtMs: now - 21_660_000 },
            ...history.samples,
          ],
        },
      }),
      now,
    );
    expect(oversized.historyRevision).toBe(-1);
    expect(oversized.trend.samples).toEqual([]);
  });

  it("rejects older, foreign and malformed native cuts; prunes markers through failed/pending/hidden clocks", () => {
    const current = snapshot();
    const now = current.measuredAtMs!;
    const history = {
      appIdentity: current.appIdentity,
      revision: 10,
      samples: [
        {
          sampleId: "past",
          valueKb: 1024,
          backendKb: 0,
          frontendKb: 1024,
          collectedAtMs: now - 60_000,
        },
      ],
      reloads: [{ sequence: 1, atMs: now - 30_000 }],
    };
    const good = acceptMemoryAttempt(emptyMemoryDisplayState(), { ...current, history }, now);
    expect(good.trend.samples).toHaveLength(2);
    expect(good.trend.samples[0]).toMatchObject({ backendKb: 0, frontendKb: 1024 });
    expect(good.reloads).toHaveLength(1);
    for (const cut of [
      { ...history, revision: 9, samples: [], reloads: [] },
      { ...history, appIdentity: "foreign" },
      { ...history, revision: NaN },
      { ...history, samples: [{ ...history.samples[0], valueKb: Infinity }] },
      { ...history, samples: [{ ...history.samples[0], frontendKb: undefined }] },
      { ...history, samples: [{ ...history.samples[0], backendKb: 1 }] },
      { ...history, samples: Array(362).fill(history.samples[0]) },
      { ...history, reloads: [{ sequence: 0, atMs: now }] },
      { ...history, reloads: [{ sequence: 1, atMs: NaN }] },
      { ...history, reloads: Array(2049).fill(history.reloads[0]) },
    ]) {
      const rejected = acceptMemoryAttempt(good, { ...current, history: cut }, now);
      expect(rejected.trend).toEqual(good.trend);
      expect(rejected.reloads).toEqual(good.reloads);
    }
    const cutoff = now - 30_000 + MEMORY_TREND_CONSTANTS.historyWindowMs;
    expect(acceptMemoryAttempt(good, null, cutoff).reloads).toHaveLength(1);
    expect(acceptMemoryAttempt(good, null, cutoff + 1).reloads).toEqual([]);
    const failedNewBirth = acceptMemoryAttempt(
      good,
      unavailable({ appIdentity: "new-birth" }),
      now,
    );
    expect(failedNewBirth.trend.samples).toEqual([]);
    expect(failedNewBirth.reloads).toEqual([]);
    expect(failedNewBirth.lastGood).toBeNull();
  });

  it("disposes delayed old-document responses without overwriting or scheduling another poll", async () => {
    let old!: (value: MemorySnapshot) => void;
    mockGetMemorySnapshot.mockReturnValueOnce(
      new Promise<MemorySnapshot>((resolve) => {
        old = resolve;
      }),
    );
    const first = render(<MemoryIndicator />);
    first.unmount();
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    await act(async () => old(snapshot({ appIdentity: "old-native", appFootprintKb: 999999 })));
    expect(indicator()).toHaveTextContent(/^96M$/);
    await advance();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(3);
    expect(indicator()).toHaveTextContent(/^96M$/);
  });

  it("expires current-run history while hidden and pending, and starts loading before its first native response", async () => {
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(snapshot({ measuredAtMs: Date.now() })),
    );
    const mounted = render(<MemoryIndicator />);
    await act(async () => {});
    await advance();
    await advance();
    details();
    expect(chartPoints()).toHaveLength(3);
    mounted.rerender(<MemoryIndicator visible={false} />);
    let resolve!: (value: MemorySnapshot) => void;
    mockGetMemorySnapshot.mockReturnValueOnce(
      new Promise<MemorySnapshot>((done) => {
        resolve = done;
      }),
    );
    await advance();
    vi.setSystemTime(Date.now() + MEMORY_TREND_CONSTANTS.historyWindowMs + 1);
    await advance(1000);
    mounted.rerender(<MemoryIndicator visible />);
    details();
    expect(chartPoints()).toEqual([]);
    await act(async () => resolve(snapshot()));
    details();
    expect(chartPoints()).toHaveLength(1);
    mounted.unmount();
    mockGetMemorySnapshot.mockReturnValue(new Promise(() => {}));
    render(<MemoryIndicator />);
    expect(indicator()).toHaveAttribute("data-memory-state", "loading");
    details();
    expect(chartPoints()).toEqual([]);
  });

  it("prunes on failed, replayed and out-of-order attempts and retains only in-window history on recovery", () => {
    const first = snapshot();
    const start = first.measuredAtMs!;
    const good = acceptMemoryAttempt(emptyMemoryDisplayState(), first, start);
    const boundary = start + MEMORY_TREND_CONSTANTS.historyWindowMs;
    expect(acceptMemoryAttempt(good, null, boundary).trend.samples).toHaveLength(1);
    for (const attempt of [null, first, snapshot({ sampleId: "older", measuredAtMs: start - 1 })]) {
      const expired = acceptMemoryAttempt(good, attempt, boundary + 1);
      expect(expired.trend.samples).toEqual([]);
      expect(expired.lastGood).toEqual(good.lastGood);
      const recovered = acceptMemoryAttempt(
        expired,
        snapshot({ sampleId: "fresh", measuredAtMs: boundary + 1 }),
        boundary + 1,
      );
      expect(recovered.trend.samples).toHaveLength(1);
    }
    const briefFailure = acceptMemoryAttempt(good, null, start + 60_000);
    const recovered = acceptMemoryAttempt(
      briefFailure,
      snapshot({ sampleId: "fresh", measuredAtMs: start + 120_000 }),
      start + 120_000,
    );
    expect(recovered.trend.samples).toHaveLength(2);
  });

  it("copies the same compact stale age and values exposed to accessibility; Escape closes details", async () => {
    const writeText = navigator.clipboard.writeText;
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockRejectedValueOnce(new Error("offline"));
    render(<MemoryIndicator />);
    await act(async () => {});
    await advance();
    openIndicatorDetails(indicator());
    fireEvent.click(screen.getByRole("button", { name: "Copy values" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining("Stale physical footprint — measured 1m 0s ago"),
    );
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining("Backend 32M\nFrontend 64M"));
    expect(indicator()).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Stale physical footprint"),
    );
    await expectCompactDetails();
    fireEvent.keyDown(indicator(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });
  it("recovers from cold rejection and schedules only after settlement", async () => {
    let resolve!: (value: MemorySnapshot) => void;
    mockGetMemorySnapshot
      .mockRejectedValueOnce(new Error("offline"))
      .mockReturnValueOnce(
        new Promise<MemorySnapshot>((done) => {
          resolve = done;
        }),
      )
      .mockImplementation(() => Promise.resolve(snapshot()));
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveTextContent("?");
    await advance();
    await advance(120_000);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    await act(async () => resolve(snapshot()));
    await advance(59_999);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(3);
  });
  it.each(["success", "failure"])(
    "ignores late %s and cancels clock/poll after unmount",
    async (outcome) => {
      let resolve!: (value: MemorySnapshot) => void;
      let reject!: (error: Error) => void;
      mockGetMemorySnapshot.mockReturnValue(
        new Promise<MemorySnapshot>((done, fail) => {
          resolve = done;
          reject = fail;
        }),
      );
      const { unmount } = render(<MemoryIndicator />);
      await advance(120_000);
      unmount();
      await act(async () => {
        if (outcome === "success") resolve(snapshot());
        else reject(new Error("offline"));
      });
      await advance();
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});

describe("selectMemoryDisplay", () => {
  it.each([null, Number.NaN, Infinity, -1])("rejects invalid backend %s", (appFootprintKb) =>
    expect(selectMemoryDisplay(snapshot({ appFootprintKb }))).toBeNull(),
  );
  it.each([Number.NaN, Infinity, -1])("rejects invalid frontend %s", (value) =>
    expect(
      selectMemoryDisplay(snapshot({ webContentFootprint: footprintBucket(2, value) })),
    ).toBeNull(),
  );
  it("rejects unverified and incomplete cohorts; permits real zero components only", () => {
    expect(selectMemoryDisplay(snapshot({ attributionStatus: "unavailable" }))).toBeNull();
    expect(
      selectMemoryDisplay(snapshot({ webContentFootprint: footprintBucket(1, 200) })),
    ).toBeNull();
    expect(selectMemoryDisplay(snapshot({ appFootprintKb: 0 }))?.totalKb).toBe(64 * 1024);
    expect(
      selectMemoryDisplay(
        snapshot({ appFootprintKb: 0, webContentFootprint: footprintBucket(2, 0) }),
      ),
    ).toBeNull();
  });
});
