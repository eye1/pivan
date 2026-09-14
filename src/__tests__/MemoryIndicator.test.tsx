import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryIndicator } from "../components/MemoryIndicator";
import { selectMemoryDisplay } from "../lib/memoryDisplay";
import type { MemorySnapshot } from "../services/workspace";
import { footprintBucket, memorySnapshot as snapshot } from "./factories/memorySnapshot";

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
  fireEvent.mouseEnter(indicator());
  return screen.getByRole("dialog");
}
async function advance(ms = 60_000) {
  await act(async () => {
    vi.advanceTimersByTime(ms);
  });
}

describe("MemoryIndicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-10T12:00:00Z"));
    mockGetMemorySnapshot.mockReset();
  });
  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });
  it("loads then shows verified footprint with same-sample breakdown and provenance", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    expect(indicator()).toHaveTextContent("—");
    await act(async () => {});
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(indicator().querySelector("svg")).toBeNull();
    const tooltip = details();
    expect(tooltip).toHaveTextContent("Backend32MFrontend64M");
    expect(tooltip).toHaveTextContent("Physical footprint");
    expect(tooltip).toHaveTextContent("Measured at");
    expect(tooltip.querySelectorAll("circle")).toHaveLength(1);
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
      expect(details()).toHaveTextContent("Backend—Frontend—");
      expect(indicator().getAttribute("aria-label")).not.toMatch(/rss/i);
    },
  );
  it.each(["rejection", "partial"])(
    "retains stale footprint, increasing age and neutral trend after %s and through a pending request",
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
      expect(screen.getByRole("dialog").querySelector("circle, polyline")).toBeNull();
      await advance(65_000);
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(3);
      expect(indicator()).toHaveTextContent("stale 2m 5s");
      expect(indicator()).toHaveAttribute("aria-label", expect.stringContaining("2m 5s"));
      await act(async () => resolve(snapshot({ appFootprintKb: 64 * 1024 })));
      expect(indicator()).toHaveTextContent(/^128M$/);
      expect(indicator()).not.toHaveClass("memory-indicator--stale");
    },
  );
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
    expect(document.querySelector(".memory-sparkline polyline")).toBeNull();
    expect(screen.getByRole("dialog")).toHaveTextContent("measured 1m 0s ago");
    await advance();
    expect(indicator()).toHaveClass("memory-indicator--stale");
  });
  it("preserves helper independence and sustained growth thresholds for fresh samples", async () => {
    let i = 0;
    mockGetMemorySnapshot.mockImplementation(() =>
      Promise.resolve(
        snapshot({
          appFootprintKb: (500 + i++ * 70) * 1024,
          webContentCount: 0,
          webContentFootprint: footprintBucket(0, 0),
          diagnosticFootprintStatus: "unavailable",
        }),
      ),
    );
    render(<MemoryIndicator />);
    await act(async () => {});
    for (let n = 0; n < 3; n++) await advance();
    expect(indicator()).toHaveClass("memory-indicator--amber");
    for (let n = 0; n < 2; n++) await advance();
    expect(indicator()).toHaveClass("memory-indicator--red");
  });
  it("copies the same stale age, timestamp and values exposed to accessibility; Escape closes details", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockRejectedValueOnce(new Error("offline"));
    render(<MemoryIndicator />);
    await act(async () => {});
    await advance();
    fireEvent.focus(indicator());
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
    fireEvent.keyDown(indicator(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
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
