import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryIndicator } from "../components/MemoryIndicator";
import type { MemorySnapshot } from "../services/workspace";

const { mockGetMemorySnapshot } = vi.hoisted(() => ({
  mockGetMemorySnapshot: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  getMemorySnapshot: mockGetMemorySnapshot,
}));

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
    footprintError: "footprint timed out after 2500 ms",
    footprintTotalKb: null,
    appFootprintKb: null,
    webContentFootprint: footprintBucket(0, 0),
    webKitGpuFootprint: footprintBucket(0, 0),
    webKitNetworkingFootprint: footprintBucket(0, 0),
    footprintAgeMs: null,
    footprintDurationMs: null,
    primaryFootprintStatus: "timeout",
    primaryFootprintError: "footprint timed out after 2500 ms",
    primaryFootprintDurationMs: null,
    diagnosticFootprintStatus: "timeout",
    diagnosticFootprintError: "footprint timed out after 2500 ms",
    diagnosticFootprintDurationMs: null,
    ...overrides,
  });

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

  function openDetails(): HTMLElement {
    const trigger = document.querySelector(".memory-indicator") as HTMLElement | null;
    expect(trigger).toBeTruthy();
    fireEvent.mouseEnter(trigger as HTMLElement);
    const details = document.querySelector(".status-details-text") as HTMLElement | null;
    expect(details).toBeTruthy();
    return details as HTMLElement;
  }

  it("renders a sparkline plus total with only a styled backend/frontend breakdown", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(snapshot());

    render(<MemoryIndicator />);

    expect(screen.getByText("—")).toHaveClass("memory-indicator--loading");

    await act(async () => {});

    const indicator = screen.getByText("96M");
    expect(indicator).toHaveClass("memory-indicator--neutral");
    expect(indicator).toHaveAttribute("data-memory-state", "neutral");
    expect(indicator).not.toHaveAttribute("title");
    const details = openDetails();
    expect(details.textContent).toBe("Backend32MFrontend64M");
    expect(details.querySelectorAll(".memory-metric-value")).toHaveLength(2);
    expect(details.textContent).not.toMatch(
      /Primary|Classification|Baseline|Delta|Evidence|RSS|helper|collection|Pi/,
    );
    expect(indicator.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(indicator.querySelectorAll("circle")).toHaveLength(1);
    expect(indicator.querySelector("polyline")).toBeNull();
    expect(indicator.textContent).not.toMatch(/Mem|footprint|RSS/);
  });

  it("uses distinct unknown styling and non-color explanation without trend classification", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(fallbackSnapshot());

    render(<MemoryIndicator />);
    await act(async () => {});

    const indicator = screen.getByText("?");
    expect(indicator).toHaveClass("memory-indicator--unknown");
    expect(indicator).toHaveAttribute("data-memory-state", "unknown");
    expect(indicator).toHaveAttribute(
      "aria-label",
      "Memory unknown, physical footprint unavailable; trend signal disabled.",
    );
    const details = openDetails();
    expect(details.textContent).toBe("Backend—Frontend—");
    expect(indicator.querySelector("circle, polyline")).toBeNull();
    expect(indicator.textContent).not.toContain("160M");
    expect(details.textContent).not.toContain("Classification:");
  });

  it("keeps the compact primary number when helper footprint diagnostics time out", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(
      snapshot({
        footprintTotalKb: 96 * 1024,
        webKitGpuFootprint: footprintBucket(0, 0),
        webKitNetworkingFootprint: footprintBucket(0, 0),
        diagnosticFootprintStatus: "timeout",
        diagnosticFootprintError: "footprint timed out after 2500 ms",
        diagnosticFootprintDurationMs: null,
      }),
    );

    render(<MemoryIndicator />);
    await act(async () => {});

    const indicator = screen.getByText("96M");
    expect(indicator).toHaveClass("memory-indicator--neutral");
    expect(indicator).toHaveAttribute(
      "aria-label",
      expect.stringContaining("Memory 96M, backend plus frontend physical footprint"),
    );
    const details = openDetails();
    expect(details.textContent).toBe("Backend32MFrontend64M");
  });

  it("ignores cached polls and exposes amber then red sustained-growth states", async () => {
    const startedAt = Date.now();
    const freshValuesMb = [500, 570, 640, 710, 780, 850];
    mockGetMemorySnapshot.mockImplementation(() => {
      const elapsed = Date.now() - startedAt;
      const freshIndex = Math.min(Math.floor(elapsed / 30_000), freshValuesMb.length - 1);
      return Promise.resolve(
        snapshot({
          footprintTotalKb: freshValuesMb[freshIndex] * 1024,
          appFootprintKb: freshValuesMb[freshIndex] * 1024,
          webContentFootprint: footprintBucket(0, 0),
          footprintAgeMs: elapsed % 30_000,
        }),
      );
    });

    render(<MemoryIndicator />);
    await act(async () => {});

    const advancePolls = async (count: number) => {
      for (let index = 0; index < count; index += 1) {
        await act(async () => {
          vi.advanceTimersByTime(5_000);
        });
      }
    };

    await advancePolls(5);
    expect(document.querySelector(".memory-sparkline circle")).toBeTruthy();
    expect(document.querySelector(".memory-sparkline polyline")).toBeNull();

    await advancePolls(13);
    expect(screen.getByText("710M")).toHaveClass("memory-indicator--amber");
    expect(screen.getByText("710M")).toHaveAttribute(
      "aria-label",
      expect.stringContaining("trend amber"),
    );

    await advancePolls(12);
    expect(screen.getByText("850M")).toHaveClass("memory-indicator--red");
    expect(screen.getByText("850M")).toHaveAttribute(
      "aria-label",
      expect.stringContaining("strong sustained growth"),
    );
    expect(
      document.querySelector(".memory-sparkline polyline")?.getAttribute("points")?.split(" "),
    ).toHaveLength(6);
  });

  it("resets trend evidence across an RSS fallback and footprint recovery", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(
        snapshot({
          footprintTotalKb: 500 * 1024,
          appFootprintKb: 500 * 1024,
          webContentFootprint: footprintBucket(0, 0),
          footprintAgeMs: 0,
        }),
      )
      .mockResolvedValueOnce(fallbackSnapshot())
      .mockResolvedValueOnce(
        snapshot({
          footprintTotalKb: 700 * 1024,
          appFootprintKb: 700 * 1024,
          webContentFootprint: footprintBucket(0, 0),
          footprintAgeMs: 0,
        }),
      );

    render(<MemoryIndicator />);
    await act(async () => {});

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("?")).toHaveClass("memory-indicator--unknown");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("700M")).toHaveClass("memory-indicator--neutral");
    expect(document.querySelector(".memory-sparkline polyline")).toBeNull();
    expect(document.querySelector(".memory-sparkline circle")).toBeTruthy();
  });

  it("shows an unavailable error before any snapshot and recovers on a later poll", async () => {
    mockGetMemorySnapshot
      .mockRejectedValueOnce(new Error("bridge unavailable"))
      .mockResolvedValueOnce(
        snapshot({
          footprintTotalKb: 200 * 1024,
          appFootprintKb: 200 * 1024,
          webContentFootprint: footprintBucket(0, 0),
        }),
      );

    render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("?")).toHaveClass("memory-indicator--unknown");
    expect(screen.getByText("?")).toHaveAttribute(
      "aria-label",
      "Memory unknown; snapshot unavailable",
    );
    expect(openDetails().textContent).toBe("Backend—Frontend—");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByLabelText(/^Memory 200M/)).toHaveClass("memory-indicator--neutral");
  });

  it("retains the last successful number, breakdown and graph on request failure", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot())
      .mockRejectedValueOnce(new Error("offline"));
    render(<MemoryIndicator />);
    await act(async () => {});
    const before = document.querySelector(".memory-sparkline")?.innerHTML;
    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("96M")).toHaveClass("memory-indicator--neutral");
    expect(openDetails().textContent).toBe("Backend32MFrontend64M");
    expect(document.querySelector(".memory-sparkline")?.innerHTML).toBe(before);
  });

  it("supports focus, copies only the visible metrics, and dismisses with Escape", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mockGetMemorySnapshot.mockResolvedValueOnce(snapshot());
    render(<MemoryIndicator />);
    await act(async () => {});
    const trigger = screen.getByLabelText(/^Memory 96M/);
    expect(trigger).toHaveAttribute("tabindex", "0");
    fireEvent.focus(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(screen.getByRole("button", { name: "Copy values" }));
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("Backend 32M\nFrontend 64M");
    fireEvent.keyDown(trigger, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("does not fabricate a missing backend component while preserving the primary total", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(snapshot({ appFootprintKb: null }));
    render(<MemoryIndicator />);
    await act(async () => {});
    expect(screen.getByLabelText(/^Memory 64M/)).toBeTruthy();
    expect(openDetails().textContent).toBe("Backend—Frontend64M");
  });

  it("ignores a late response after unmount", async () => {
    let resolve!: (value: MemorySnapshot) => void;
    mockGetMemorySnapshot.mockReturnValue(
      new Promise<MemorySnapshot>((done) => {
        resolve = done;
      }),
    );
    const { unmount } = render(<MemoryIndicator />);
    expect(
      document.querySelector(".memory-sparkline circle, .memory-sparkline polyline"),
    ).toBeNull();
    unmount();
    await act(async () => {
      resolve(snapshot());
      vi.advanceTimersByTime(10_000);
    });
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(1);
  });

  it("keeps an unknown snapshot through failures, handles invalid RSS, and cancels polling", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(fallbackSnapshot({ totalRssKb: Number.NaN }))
      .mockRejectedValueOnce(new Error("next poll failed"));

    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    const { unmount } = render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("?")).toHaveClass("memory-indicator--unknown");
    expect(openDetails().textContent).toBe("Backend—Frontend—");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("?")).toHaveClass("memory-indicator--unknown");

    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
  });
});
