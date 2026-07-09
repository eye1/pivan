import { act, render, screen } from "@testing-library/react";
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
  ...overrides,
});

describe("MemoryIndicator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockGetMemorySnapshot.mockReset();
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it("renders loading state, then formats a footprint-first memory snapshot and tooltip", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(snapshot());

    render(<MemoryIndicator />);

    expect(screen.getByText("Mem —")).toHaveAttribute("title", "Loading memory snapshot…");

    await act(async () => {});

    expect(screen.getByText("Mem 112M footprint")).toHaveAttribute(
      "title",
      [
        "Physical footprint (macOS)",
        "Physical footprint total: 112M (fresh, collection 123 ms)",
        "Pivan backend: 32M footprint (pid 1234)",
        "WebContent: 64M footprint across 2 processes; largest 48M",
        "WebKit GPU: 12M footprint across 1 process; largest 12M",
        "WebKit Networking: 4M footprint across 1 process; largest 4M",
        "",
        "RSS diagnostics",
        "Pivan backend: 64M RSS (pid 1234)",
        "WebContent: 128M RSS across 2 processes; largest 96M",
        "WebKit GPU: 12M RSS across 1 process; largest 12M",
        "WebKit Networking: 4M RSS across 1 process; largest 4M",
        "Badge-equivalent RSS fallback: backend + largest WebContent = 160M RSS",
        "Process-tree total: 288M RSS",
        "",
        "Live child processes",
        "Direct Pi children: 80M RSS across 1 process; largest 80M",
        "Defunct direct Pi children: 3",
        "Other direct children: — RSS across 0 processes; largest —",
      ].join("\n"),
    );
  });

  it("labels RSS fallback when footprint is unavailable", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(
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
      }),
    );

    render(<MemoryIndicator />);
    await act(async () => {});

    expect(screen.getByText("Mem 160M RSS")).toHaveAttribute(
      "title",
      expect.stringContaining(
        "Physical footprint unavailable (timeout — footprint timed out after 2500 ms); primary value is RSS fallback.",
      ),
    );
  });

  it("shows an unavailable error before any snapshot and recovers on a later poll", async () => {
    mockGetMemorySnapshot
      .mockRejectedValueOnce(new Error("bridge unavailable"))
      .mockResolvedValueOnce(snapshot({ footprintTotalKb: 200 * 1024 }));

    render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("Mem —")).toHaveClass("memory-indicator-error");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByText("Mem 200M footprint")).not.toHaveClass("memory-indicator-error");
  });

  it("keeps the last snapshot through failures, handles invalid sizes, polls, and cancels on unmount", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(
        snapshot({ footprintTotalKb: Number.NaN, totalRssKb: Number.NaN, webContentCount: 0 }),
      )
      .mockRejectedValueOnce(new Error("next poll failed"))
      .mockResolvedValueOnce(snapshot({ totalRssKb: 1024 }));

    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    const { unmount } = render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("Mem — RSS")).toHaveAttribute(
      "title",
      expect.stringContaining(
        "Badge-equivalent RSS fallback: backend + largest WebContent = — RSS",
      ),
    );

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("Mem — RSS")).not.toHaveClass("memory-indicator-error");

    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
  });
});
