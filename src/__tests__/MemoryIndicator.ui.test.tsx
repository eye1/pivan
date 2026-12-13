import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { MemoryIndicator } from "../features/preferences/ui/MemoryIndicator";
import { MemoryHistoryChart } from "../features/preferences/ui/MemoryHistoryChart";
import type { MemorySnapshot } from "../shared/diagnostics";
import { MEMORY_TREND_CONSTANTS } from "../shared/diagnostics/memoryTrend";
import { memorySnapshot as snapshot, piMemory } from "./factories/memorySnapshot";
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
const { collect } = vi.hoisted(() => ({ collect: vi.fn<() => Promise<MemorySnapshot>>() }));
vi.mock("../services/workspace", () => ({ getMemorySnapshot: collect }));

const minute = MEMORY_TREND_CONSTANTS.pollMs;
const button = () => screen.getByRole("button", { name: /^Memory / });
const dialog = () => screen.getByRole("dialog", { name: "Memory details" });
const close = () => within(dialog()).getByRole("button", { name: "Close memory details" });
const copy = () => within(dialog()).getByRole("button", { name: "Copy values" });
const open = () => fireEvent.click(button());
const settle = () => act(async () => {});
const advance = (ms: number = minute) =>
  act(async () => {
    vi.advanceTimersByTime(ms);
  });
const fresh = () => Promise.resolve(snapshot({ measuredAtMs: Date.now() }));
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
const pending = () => {
  const reply = deferred<MemorySnapshot>();
  collect.mockReturnValueOnce(reply.promise);
  return reply;
};
const writeText = vi.fn<(text: string) => Promise<void>>();
const clipboard = (value: Pick<Clipboard, "writeText"> | undefined) =>
  Object.defineProperty(navigator, "clipboard", { value, configurable: true });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-07-10T12:00:00Z"));
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  collect.mockReset().mockImplementation(fresh);
  resetMemoryChartMock();
  writeText.mockReset().mockResolvedValue(undefined);
  clipboard({ writeText });
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.restoreAllMocks();
  clipboard(undefined);
});

it("opens only by button activation, traps focus and restores the opener on every dismissal", async () => {
  const view = render(<MemoryIndicator />);
  await settle();
  const opener = button();
  expect(opener.tagName).toBe("BUTTON");
  expect(opener).toHaveAttribute("type", "button");
  expect(opener).toHaveAttribute("aria-haspopup", "dialog");
  expect(opener).toHaveAttribute("aria-expanded", "false");
  expect(within(view.container).getAllByRole("button")).toEqual([opener]);
  expect(opener.querySelector("svg")).toBeNull();
  fireEvent.mouseEnter(opener);
  await advance(1000);
  expect(screen.queryByRole("dialog")).toBeNull();
  act(() => opener.focus());
  await advance(2000);
  expect(opener).toHaveFocus();
  expect(screen.queryByRole("dialog")).toBeNull();
  open();
  expect(dialog()).toHaveAttribute("aria-modal", "true");
  expect(opener).toHaveAttribute("aria-expanded", "true");
  expect(opener).toHaveAttribute("aria-controls", dialog().id);
  expect(close()).toHaveFocus();
  act(() => opener.focus());
  expect(close()).toHaveFocus();
  fireEvent.keyDown(close(), { key: "Tab", shiftKey: true });
  expect(copy()).toHaveFocus();
  fireEvent.keyDown(copy(), { key: "Tab" });
  expect(close()).toHaveFocus();
  fireEvent.keyDown(copy(), { key: "Escape" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(opener).toHaveFocus();
  open();
  fireEvent.click(close());
  expect(opener).toHaveFocus();
  open();
  fireEvent.click(document.querySelector(".memory-details-backdrop")!);
  await advance(2000);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(opener).toHaveFocus();
  expect(collect).toHaveBeenCalledTimes(1);
});

it("keeps the same dialog and focused control through pointer departure and polling", async () => {
  render(<MemoryIndicator />);
  await settle();
  open();
  const opened = dialog();
  fireEvent.mouseLeave(button());
  fireEvent.mouseLeave(opened);
  fireEvent.click(opened);
  act(() => copy().focus());
  await advance();
  expect(dialog()).toBe(opened);
  expect(copy()).toHaveFocus();
  expect(collect).toHaveBeenCalledTimes(2);
});

it.each([
  {
    name: "loading",
    state: "loading",
    value: "—",
    caption: "Loading memory snapshot",
    parts: ["—", "—", "loading"],
    qualification: "not included in total",
  },
  {
    name: "fresh",
    state: "neutral",
    value: "96M",
    caption: "Physical footprint — measured 0s ago.",
    parts: ["32M", "64M", "320M"],
    qualification: "not included in total; tools excluded · 3 skipped",
  },
  {
    name: "stale",
    state: "stale",
    value: "96M",
    caption: "Stale physical footprint — measured 1m 0s ago; collection pending.",
    parts: ["32M", "64M", "320M; collection pending"],
    qualification: "not included in total; tools excluded · 3 skipped",
  },
])(
  "wires $name wording to the visible details, Copy and accessible name",
  async ({ name, state, value, caption, parts, qualification }) => {
    if (name === "loading") pending();
    else
      collect.mockResolvedValueOnce(
        snapshot({
          measuredAtMs: Date.now(),
          piMemory: piMemory({ scope: "pi-only", skippedCount: 3 }),
        }),
      );
    render(<MemoryIndicator />);
    await settle();
    if (name === "stale") {
      pending();
      await advance();
    }
    expect(button()).toHaveTextContent(state === "stale" ? `${value}stale 1m 0s` : value);
    expect(button()).toHaveAttribute("data-memory-state", state);
    expect(button()).toHaveClass(`memory-indicator--${state}`);
    open();
    expect(dialog().querySelectorAll(".memory-details-caption")).toHaveLength(1);
    expect(dialog().querySelector(".memory-details-caption")).toHaveTextContent(caption);
    const labels = ["Backend", "Frontend", "CLI processes"];
    const rows = [...dialog().querySelectorAll(".memory-metric")];
    expect(rows.map((row) => row.querySelector(".memory-metric-label")?.textContent)).toEqual(
      labels,
    );
    expect(rows.map((row) => row.querySelector(".memory-metric-value")?.textContent)).toEqual(
      parts,
    );
    expect(rows[2].querySelector(".memory-metric-qualification")).toHaveTextContent(qualification);
    const text = `${caption}\n${labels.map((label, index) => `${label} ${parts[index]}`).join("\n")} · ${qualification}`;
    fireEvent.click(copy());
    await settle();
    expect(writeText).toHaveBeenCalledExactlyOnceWith(text);
    expect(button()).toHaveAccessibleName(`Memory ${value}. ${text}`);
    expect(chartLatest()?.[1]).toBe(state === "neutral" ? 96 : undefined);
    expect(chartPoints()).toHaveLength(state === "neutral" ? 1 : 0);
  },
);

it.each(["success", "missing", "rejected"] as const)(
  "keeps %s Copy feedback inside the modal and resets it",
  async (result) => {
    if (result === "missing") clipboard(undefined);
    if (result === "rejected") writeText.mockRejectedValue(new Error("denied"));
    render(<MemoryIndicator />);
    await settle();
    open();
    const opened = dialog();
    fireEvent.click(copy());
    await settle();
    expect(
      within(opened).getByRole("button", { name: result === "success" ? "Copied" : "Copy failed" }),
    ).toBeVisible();
    expect(dialog()).toBe(opened);
    await advance(1600);
    expect(copy()).toBeVisible();
    fireEvent.click(close());
    open();
    expect(copy()).toBeVisible();
    expect(collect).toHaveBeenCalledTimes(1);
  },
);

it.each(["hide", "unmount"] as const)(
  "retires pending Copy on %s without focusing a removed opener",
  async (mode) => {
    const reply = deferred<void>();
    writeText.mockReturnValueOnce(reply.promise);
    const view = render(<MemoryIndicator />);
    await settle();
    open();
    const focus = vi.spyOn(button(), "focus");
    fireEvent.click(copy());
    if (mode === "hide") view.rerender(<MemoryIndicator visible={false} />);
    else view.unmount();
    await act(async () => reply.resolve());
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(focus).not.toHaveBeenCalled();
    if (mode === "hide") {
      view.rerender(<MemoryIndicator />);
      expect(button()).toHaveAttribute("aria-expanded", "false");
      open();
      expect(copy()).toBeVisible();
      view.unmount();
    }
    await advance(0);
    expect(vi.getTimerCount()).toBe(0);
  },
);

it("freezes age on blur, catches up on focus and samples while blurred", async () => {
  render(<MemoryIndicator />);
  await settle();
  const focus = (focused: boolean) => {
    vi.mocked(document.hasFocus).mockReturnValue(focused);
    act(() => window.dispatchEvent(new Event(focused ? "focus" : "blur")));
  };
  focus(false);
  await advance(5000);
  expect(button()).toHaveAccessibleName(/measured 0s ago/);
  focus(true);
  expect(button()).toHaveAccessibleName(/measured 5s ago/);
  focus(false);
  expect(vi.getTimerCount()).toBe(1);
  await advance(minute - 5000);
  expect(collect).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(1);
});

it("collects and retains history from hidden startup without writing or restarting", async () => {
  const write = vi.spyOn(Storage.prototype, "setItem");
  const view = render(<MemoryIndicator visible={false} />);
  await settle();
  expect(view.container).toBeEmptyDOMElement();
  await advance();
  view.rerender(<MemoryIndicator />);
  expect(button()).toHaveTextContent(/^96M$/);
  open();
  expect(chartPoints()).toHaveLength(2);
  view.rerender(<MemoryIndicator visible={false} />);
  expect(view.container).toBeEmptyDOMElement();
  expect(screen.queryByRole("dialog")).toBeNull();
  view.rerender(<MemoryIndicator />);
  expect(button()).toHaveAttribute("aria-expanded", "false");
  expect(collect).toHaveBeenCalledTimes(2);
  expect(write).not.toHaveBeenCalled();
});

it.each(["success", "failure"] as const)(
  "repeated hides do not duplicate or cancel pending %s and cadence restarts at settlement",
  async (result) => {
    const view = render(<MemoryIndicator />);
    await settle();
    open();
    const reply = pending();
    await advance();
    for (let toggle = 0; toggle < 3; toggle++) {
      view.rerender(<MemoryIndicator visible={false} />);
      expect(view.container).toBeEmptyDOMElement();
      view.rerender(<MemoryIndicator />);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(button()).toHaveTextContent("96Mstale");
    }
    view.rerender(<MemoryIndicator visible={false} />);
    await advance(2 * minute);
    expect(collect).toHaveBeenCalledTimes(2);
    await act(async () => {
      if (result === "success") reply.resolve(snapshot({ appFootprintKb: 64 * 1024 }));
      else reply.reject(new Error("offline"));
    });
    view.rerender(<MemoryIndicator />);
    expect(button()).toHaveTextContent(result === "success" ? /^128M$/ : /96Mstale/);
    open();
    expect(chartPoints()).toHaveLength(result === "success" ? 2 : 0);
    await advance(minute - 1);
    expect(collect).toHaveBeenCalledTimes(2);
    await advance(1);
    expect(collect).toHaveBeenCalledTimes(3);
  },
);

it("recovers after cold rejection and polls only after a pending request completes", async () => {
  collect.mockRejectedValueOnce(new Error("offline"));
  const reply = pending();
  render(<MemoryIndicator />);
  await settle();
  expect(button()).toHaveTextContent(/^\?$/);
  await advance();
  await advance(2 * minute);
  expect(collect).toHaveBeenCalledTimes(2);
  await act(async () => reply.resolve(snapshot()));
  expect(button()).toHaveTextContent(/^96M$/);
  await advance(minute - 1);
  expect(collect).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(collect).toHaveBeenCalledTimes(3);
});

it.each(["success", "failure"] as const)(
  "retires a late %s from an unmounted document",
  async (result) => {
    const reply = pending();
    const old = render(<MemoryIndicator />);
    await advance(2 * minute);
    expect(collect).toHaveBeenCalledTimes(1);
    old.unmount();
    expect(vi.getTimerCount()).toBe(0);
    render(<MemoryIndicator />);
    await settle();
    await act(async () => {
      if (result === "success")
        reply.resolve(snapshot({ appIdentity: "old-native", appFootprintKb: 999999 }));
      else reply.reject(new Error("offline"));
    });
    expect(button()).toHaveTextContent(/^96M$/);
    await advance();
    expect(collect).toHaveBeenCalledTimes(3);
    expect(button()).toHaveTextContent(/^96M$/);
  },
);

it("hydrates reload markers and prunes them while still hidden and pending", async () => {
  const atMs = Date.now() - minute;
  collect.mockResolvedValueOnce(
    snapshot({
      history: {
        appIdentity: snapshot().appIdentity,
        revision: 1,
        samples: [{ sampleId: "before-reload", valueKb: 80 * 1024, collectedAtMs: atMs }],
        reloads: [{ sequence: 7, atMs }],
      },
    }),
  );
  const view = render(<MemoryIndicator />);
  await settle();
  open();
  expect(screen.getByRole("img", { name: /Physical footprint history/ })).toHaveAccessibleName(
    /UI reload 7 — /,
  );
  expect(chartReloadLines()).toEqual([{ xAxis: atMs }]);
  expect(chartPoints()).toHaveLength(2);
  view.rerender(<MemoryIndicator visible={false} />);
  const reply = pending();
  await advance();
  vi.setSystemTime(atMs + MEMORY_TREND_CONSTANTS.historyWindowMs + minute);
  await advance(1000);
  view.rerender(<MemoryIndicator />);
  open();
  expect(screen.getByRole("img")).not.toHaveAccessibleName(/UI reload 7 — /);
  expect(chartReloadLines()).toEqual([]);
  expect(chartPoints()).toEqual([]);
  await act(async () => reply.resolve(snapshot()));
  expect(chartPoints()).toHaveLength(1);
});

it("creates one chart per open, redraws on a poll but not on seconds, and disposes on close, hide and unmount", async () => {
  const view = render(<MemoryIndicator />);
  await settle();
  expect(chartInstances()).toHaveLength(0);
  open();
  expect(chartInstances()).toHaveLength(1);
  expect(liveChartCount()).toBe(1);
  expect(screen.getByRole("img", { name: /Physical footprint history/ })).toHaveClass(
    "memory-history-chart",
  );
  const draws = setOptionCalls();
  expect(draws).toBeGreaterThan(0);
  await advance(5000);
  expect(setOptionCalls()).toBe(draws);
  await advance(minute);
  expect(chartInstances()).toHaveLength(1);
  expect(chartPoints()).toHaveLength(2);
  fireEvent.click(close());
  expect(liveChartCount()).toBe(0);
  open();
  expect(chartInstances()).toHaveLength(2);
  view.rerender(<MemoryIndicator visible={false} />);
  expect(liveChartCount()).toBe(0);
  view.rerender(<MemoryIndicator />);
  open();
  expect(liveChartCount()).toBe(1);
  view.unmount();
  expect(liveChartCount()).toBe(0);
  await advance();
  expect(collect).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});

it("redraws a same-total changed split without creating another chart", () => {
  const sample = { valueKb: 102400, backendKb: 20480, frontendKb: 81920, collectedAtMs: 100000 };
  const view = render(<MemoryHistoryChart samples={[sample]} reloads={[]} now={100000} />);
  const draws = setOptionCalls();
  view.rerender(
    <MemoryHistoryChart
      samples={[{ ...sample, backendKb: 30720, frontendKb: 71680 }]}
      reloads={[]}
      now={100001}
    />,
  );
  expect(setOptionCalls()).toBe(draws + 1);
  expect(chartInstances()).toHaveLength(1);
  expect(chartPoints()[0]).toEqual([100000, 30]);
});
