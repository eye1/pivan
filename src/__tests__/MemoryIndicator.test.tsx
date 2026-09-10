import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryIndicator } from "../components/MemoryIndicator";
import { selectMemoryDisplay } from "../lib/memoryDisplay";
import type { MemorySnapshot } from "../services/workspace";

const { mockGetMemorySnapshot } = vi.hoisted(() => ({ mockGetMemorySnapshot: vi.fn() }));
vi.mock("../services/workspace", () => ({ getMemorySnapshot: mockGetMemorySnapshot }));
const rssBucket = (count: number, totalRssKb: number, largestRssKb = totalRssKb) => ({
  count,
  totalRssKb,
  largestRssKb,
});
const footprintBucket = (count: number, totalKb: number, largestKb = totalKb) => ({
  count,
  totalKb,
  largestKb,
});
const snapshot = (overrides: Partial<MemorySnapshot> = {}): MemorySnapshot => ({
  appPid: 1234,
  appRssKb: 64 * 1024,
  webContentLargestRssKb: 96 * 1024,
  webContentTotalRssKb: 128 * 1024,
  webContentCount: 2,
  webContent: rssBucket(2, 128 * 1024, 96 * 1024),
  webKitGpu: rssBucket(1, 12 * 1024),
  webKitNetworking: rssBucket(1, 4 * 1024),
  directPiChildren: rssBucket(1, 80 * 1024),
  defunctDirectPiChildren: 3,
  otherDirectChildren: rssBucket(0, 0),
  processes: {
    webContent: [],
    webKitGpu: [],
    webKitNetworking: [],
    directPiChildren: [],
    otherDirectChildren: [],
    defunctDirectChildren: [],
  },
  totalRssKb: 160 * 1024,
  processTreeTotalRssKb: 288 * 1024,
  footprintStatus: "available",
  footprintError: null,
  footprintTotalKb: 112 * 1024,
  appFootprintKb: 32 * 1024,
  webContentFootprint: footprintBucket(2, 64 * 1024, 48 * 1024),
  webKitGpuFootprint: footprintBucket(1, 12 * 1024),
  webKitNetworkingFootprint: footprintBucket(1, 4 * 1024),
  footprintAgeMs: 750,
  footprintDurationMs: 123,
  primaryFootprintStatus: "available",
  primaryFootprintError: null,
  primaryFootprintDurationMs: 123,
  diagnosticFootprintStatus: "available",
  diagnosticFootprintError: null,
  diagnosticFootprintDurationMs: 90,
  ...overrides,
});
const fallbackSnapshot = (overrides: Partial<MemorySnapshot> = {}) =>
  snapshot({
    footprintStatus: "timeout",
    primaryFootprintStatus: "timeout",
    footprintError: "footprint timed out after 7500 ms",
    primaryFootprintError: "footprint timed out after 7500 ms",
    footprintTotalKb: null,
    appFootprintKb: null,
    webContentFootprint: footprintBucket(0, 0),
    footprintAgeMs: null,
    footprintDurationMs: null,
    primaryFootprintDurationMs: null,
    ...overrides,
  });

function indicator() {
  return document.querySelector(".memory-indicator") as HTMLElement;
}
function openDetails() {
  fireEvent.mouseEnter(indicator());
  return screen.getByRole("dialog");
}
async function poll() {
  await act(async () => {
    vi.advanceTimersByTime(60_000);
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

  it("shows only the preferred number in the toolbar and the chart/breakdown in the tooltip", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    render(<MemoryIndicator />);
    expect(indicator()).toHaveTextContent("—");
    expect(indicator()).toHaveClass("memory-indicator--loading");
    await act(async () => {});
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(indicator().querySelector("svg")).toBeNull();
    expect(document.querySelector(".memory-sparkline")).toBeNull();
    const details = openDetails();
    expect(details.querySelector(".memory-breakdown")).toHaveTextContent("Backend32MFrontend64M");
    expect(details).toHaveTextContent("Physical footprint");
    expect(details.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(details.querySelectorAll("circle")).toHaveLength(1);
    expect(details.querySelector("polyline")).toBeNull();
  });

  it.each(["timeout", "parse_failed", "unavailable", "not_macos"])(
    "uses labelled all-WebContent RSS for %s footprint",
    async (status) => {
      mockGetMemorySnapshot.mockResolvedValue(fallbackSnapshot({ primaryFootprintStatus: status }));
      render(<MemoryIndicator />);
      await act(async () => {});
      expect(indicator()).toHaveTextContent(/^192MRSS$/);
      expect(indicator()).toHaveClass("memory-indicator--rss");
      expect(indicator()).toHaveAttribute("aria-label", expect.stringContaining("rss fallback"));
      const details = openDetails();
      expect(details.querySelector(".memory-breakdown")).toHaveTextContent(
        "Backend64MFrontend128M",
      );
      expect(details).toHaveTextContent("shared pages may be counted more than once");
      expect(details).toHaveTextContent("No current footprint history");
      expect(details.querySelector("circle, polyline")).toBeNull();
    },
  );

  it("preserves footprint when independent helper diagnostics fail", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot({ diagnosticFootprintStatus: "timeout" }));
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveTextContent(/^96M$/);
    expect(openDetails().querySelector(".memory-breakdown")).toHaveTextContent(
      "Backend32MFrontend64M",
    );
  });

  it("retains amber/red footprint classification with fresh minute-spaced readings", async () => {
    const startedAt = Date.now();
    const values = [500, 570, 640, 710, 780, 850];
    mockGetMemorySnapshot.mockImplementation(() => {
      const elapsed = Date.now() - startedAt;
      return Promise.resolve(
        snapshot({
          appFootprintKb: values[Math.min(Math.floor(elapsed / 60_000), 5)] * 1024,
          webContentCount: 0,
          webContentFootprint: footprintBucket(0, 0),
          footprintAgeMs: 0,
        }),
      );
    });
    render(<MemoryIndicator />);
    await act(async () => {});
    openDetails();
    expect(document.querySelectorAll(".memory-sparkline circle")).toHaveLength(1);
    expect(document.querySelector(".memory-sparkline polyline")).toBeNull();
    for (let i = 0; i < 3; i++) await poll();
    expect(indicator()).toHaveClass("memory-indicator--amber");
    for (let i = 0; i < 2; i++) await poll();
    expect(indicator()).toHaveClass("memory-indicator--red");
    expect(
      document.querySelector(".memory-sparkline polyline")?.getAttribute("points")?.split(" "),
    ).toHaveLength(6);
  });

  it("resets footprint history through fallback and starts fresh on recovery", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockResolvedValueOnce(fallbackSnapshot())
      .mockResolvedValueOnce(snapshot({ appFootprintKb: 700 * 1024, footprintAgeMs: 0 }));
    render(<MemoryIndicator />);
    await act(async () => {});
    openDetails();
    await poll();
    expect(indicator()).toHaveTextContent("192MRSS");
    expect(
      document.querySelector(".memory-sparkline circle, .memory-sparkline polyline"),
    ).toBeNull();
    await poll();
    expect(indicator()).toHaveClass("memory-indicator--neutral");
    expect(document.querySelector(".memory-sparkline polyline")).toBeNull();
    expect(document.querySelector(".memory-sparkline circle")).toBeTruthy();
  });

  it("clears stale numbers and history on invoke failure and recovers automatically", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    openDetails();
    await poll();
    expect(indicator()).toHaveTextContent("?");
    expect(indicator()).toHaveClass("memory-indicator--unknown");
    expect(screen.getByRole("dialog")).toHaveTextContent("Backend—Frontend—");
    expect(
      document.querySelector(".memory-sparkline circle, .memory-sparkline polyline"),
    ).toBeNull();
    await poll();
    expect(indicator()).toHaveTextContent(/^96M$/);
  });

  it("recovers from a cold-start rejection", async () => {
    mockGetMemorySnapshot
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveTextContent("?");
    await poll();
    expect(indicator()).toHaveTextContent(/^96M$/);
  });

  it.each([false, true])(
    "preserves focus, Escape and metric-qualified copy (RSS=%s)",
    async (rss) => {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
      mockGetMemorySnapshot.mockResolvedValue(rss ? fallbackSnapshot() : snapshot());
      render(<MemoryIndicator />);
      await act(async () => {});
      expect(indicator()).toHaveAttribute("tabindex", "0");
      fireEvent.focus(indicator());
      expect(indicator()).toHaveAttribute("aria-expanded", "true");
      fireEvent.click(screen.getByRole("button", { name: "Copy values" }));
      await act(async () => {});
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining(rss ? "RSS fallback" : "Physical footprint"),
      );
      expect(writeText).toHaveBeenCalledWith(
        expect.stringContaining(rss ? "Backend 64M\nFrontend 128M" : "Backend 32M\nFrontend 64M"),
      );
      fireEvent.keyDown(indicator(), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    },
  );

  it.each(["success", "failure"])(
    "waits a full minute after slow %s settlement before polling again",
    async (outcome) => {
      let resolve!: (value: MemorySnapshot) => void;
      let reject!: (error: Error) => void;
      mockGetMemorySnapshot
        .mockReturnValueOnce(
          new Promise<MemorySnapshot>((done, fail) => {
            resolve = done;
            reject = fail;
          }),
        )
        .mockResolvedValue(snapshot());
      render(<MemoryIndicator />);
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
      await act(async () => {
        vi.advanceTimersByTime(120_000);
      });
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (outcome === "success") resolve(snapshot());
        else reject(new Error("offline"));
      });
      expect(indicator()).toHaveTextContent(outcome === "success" ? /^96M$/ : /^\?$/);
      await act(async () => {
        vi.advanceTimersByTime(59_999);
      });
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
      expect(indicator()).toHaveTextContent(/^96M$/);
      await act(async () => {
        vi.advanceTimersByTime(59_999);
      });
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
      await act(async () => {
        vi.advanceTimersByTime(1);
      });
      expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(3);
    },
  );

  it.each(["success", "failure"])("ignores late %s after unmount", async (outcome) => {
    let resolve!: (value: MemorySnapshot) => void;
    let reject!: (error: Error) => void;
    mockGetMemorySnapshot.mockReturnValue(
      new Promise<MemorySnapshot>((done, fail) => {
        resolve = done;
        reject = fail;
      }),
    );
    const { unmount } = render(<MemoryIndicator />);
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => {
      if (outcome === "success") resolve(snapshot());
      else reject(new Error("offline"));
    });
    await poll();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("cancels a scheduled poll on unmount", async () => {
    mockGetMemorySnapshot.mockResolvedValue(snapshot());
    const { unmount } = render(<MemoryIndicator />);
    await act(async () => {});
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await poll();
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
  });

  it("shows honest unknown when neither metric is usable", async () => {
    mockGetMemorySnapshot.mockResolvedValue(fallbackSnapshot({ appRssKb: Number.NaN }));
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(indicator()).toHaveTextContent("?");
    expect(openDetails()).toHaveTextContent("Backend—Frontend—");
  });
});

describe("selectMemoryDisplay", () => {
  it.each([null, Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "rejects missing/invalid footprint backend %s",
    (appFootprintKb) => {
      expect(selectMemoryDisplay(snapshot({ appFootprintKb }))?.metric).toBe("rss");
    },
  );
  it("rejects a partial frontend footprint rather than inventing a complete total", () => {
    expect(
      selectMemoryDisplay(snapshot({ webContentFootprint: footprintBucket(1, 12) }))?.metric,
    ).toBe("rss");
  });
  it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])(
    "rejects invalid relevant RSS %s",
    (value) => {
      expect(selectMemoryDisplay(fallbackSnapshot({ appRssKb: value }))).toBeNull();
      expect(selectMemoryDisplay(fallbackSnapshot({ webContentTotalRssKb: value }))).toBeNull();
    },
  );
  it("allows real zero components but not a zero total; ignores legacy aggregates", () => {
    expect(selectMemoryDisplay(fallbackSnapshot({ appRssKb: 0 }))?.totalKb).toBe(128 * 1024);
    expect(
      selectMemoryDisplay(fallbackSnapshot({ appRssKb: 0, webContentTotalRssKb: 0 })),
    ).toBeNull();
    expect(selectMemoryDisplay(fallbackSnapshot({ totalRssKb: Number.NaN }))?.totalKb).toBe(
      192 * 1024,
    );
    expect(selectMemoryDisplay(snapshot({ primaryFootprintStatus: undefined }))?.metric).toBe(
      "footprint",
    );
  });
});
