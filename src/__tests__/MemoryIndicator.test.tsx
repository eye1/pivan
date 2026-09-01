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

  it("renders a compact backend plus frontend footprint value with concise neutral diagnostics", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(snapshot());

    render(<MemoryIndicator />);

    expect(screen.getByText("—")).toHaveClass("memory-indicator--loading");

    await act(async () => {});

    const indicator = screen.getByText("96M");
    expect(indicator).toHaveClass("memory-indicator--neutral");
    expect(indicator).toHaveAttribute("data-memory-state", "neutral");
    expect(indicator).not.toHaveAttribute("title");
    const details = openDetails();
    expect(details.textContent).toContain(
      "Primary: 96M backend + frontend physical footprint (backend 32M + frontend 64M; fresh, collection 123 ms).",
    );
    expect(details.textContent).toContain("Classification: neutral");
    expect(details.textContent).toContain("Baseline: 96M");
    expect(details.textContent).toContain("Delta: 0M (0%)");
    expect(details.textContent).toContain("Evidence: 1 fresh sample over 0s");
    expect(details.textContent).toContain(
      "Excludes WebKit GPU/Networking helpers and spawned Pi sessions from the primary number.",
    );
    expect(details.textContent).toContain("helper footprint available (collection 90 ms)");
    expect(details.textContent).toContain("helper footprint GPU 12M, Networking 4M");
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
      "Memory unknown, physical footprint unavailable; RSS diagnostics available in tooltip; trend signal disabled.",
    );
    const details = openDetails();
    expect(details.textContent).toContain(
      "Primary physical footprint unavailable (timeout — footprint timed out after 2500 ms); compact memory value is unknown and RSS diagnostics remain available below.",
    );
    expect(details.textContent).toContain(
      "Unavailable while physical footprint is unknown; RSS values are not added to footprint history.",
    );
    expect(details.textContent).toContain("Diagnostics: RSS fallback 160M");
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
    expect(details.textContent).toContain("Primary: 96M backend + frontend physical footprint");
    expect(details.textContent).toContain(
      "helper footprint partial/unavailable (timeout — footprint timed out after 2500 ms)",
    );
    expect(details.textContent).toContain("helper footprint GPU —, Networking —");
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
    const growingDetails = openDetails();
    expect(growingDetails.textContent).toContain("Evidence: 1 fresh sample over 0s");

    await advancePolls(13);
    expect(screen.getByText("710M")).toHaveClass("memory-indicator--amber");
    expect(screen.getByText("710M")).toHaveAttribute(
      "aria-label",
      expect.stringContaining("trend amber"),
    );

    await advancePolls(12);
    expect(screen.getByText("850M")).toHaveClass("memory-indicator--red");
    expect(growingDetails.textContent).toContain("Classification: red");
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
    expect(openDetails().textContent).toContain("Evidence: 1 fresh sample over 0s");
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
    expect(openDetails().textContent).toContain("Memory snapshot unavailable");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByText("200M")).toHaveClass("memory-indicator--neutral");
  });

  it("keeps the last snapshot through failures, handles invalid sizes, and cancels polling", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(fallbackSnapshot({ totalRssKb: Number.NaN }))
      .mockRejectedValueOnce(new Error("next poll failed"));

    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    const { unmount } = render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("?")).toHaveClass("memory-indicator--unknown");
    expect(openDetails().textContent).toContain(
      "Diagnostics: RSS fallback — (backend + largest frontend)",
    );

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
