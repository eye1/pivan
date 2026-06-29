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

const snapshot = (overrides: Partial<MemorySnapshot> = {}): MemorySnapshot => ({
  appPid: 1234,
  appRssKb: 64 * 1024,
  webContentLargestRssKb: 96 * 1024,
  webContentTotalRssKb: 128 * 1024,
  webContentCount: 2,
  totalRssKb: 160 * 1024,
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

  it("renders loading state, then formats a successful memory snapshot and tooltip", async () => {
    mockGetMemorySnapshot.mockResolvedValueOnce(snapshot());

    render(<MemoryIndicator />);

    expect(screen.getByText("Mem —")).toHaveAttribute("title", "Loading memory snapshot…");

    await act(async () => {});

    expect(screen.getByText("Mem 160M")).toHaveAttribute(
      "title",
      [
        "RepoHub backend: 64M RSS (pid 1234)",
        "Largest WebContent candidate: 96M RSS",
        "All WebContent candidates: 128M RSS across 2",
        "Badge: backend + largest WebContent candidate = 160M RSS",
      ].join("\n"),
    );
  });

  it("shows an unavailable error before any snapshot and recovers on a later poll", async () => {
    mockGetMemorySnapshot
      .mockRejectedValueOnce(new Error("bridge unavailable"))
      .mockResolvedValueOnce(snapshot({ totalRssKb: 204_800 }));

    render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("Mem —")).toHaveClass("memory-indicator-error");

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });

    expect(screen.getByText("Mem 200M")).not.toHaveClass("memory-indicator-error");
  });

  it("keeps the last snapshot through failures, handles invalid sizes, polls, and cancels on unmount", async () => {
    mockGetMemorySnapshot
      .mockResolvedValueOnce(snapshot({ totalRssKb: Number.NaN, webContentCount: 0 }))
      .mockRejectedValueOnce(new Error("next poll failed"))
      .mockResolvedValueOnce(snapshot({ totalRssKb: 1024 }));

    const clearIntervalSpy = vi.spyOn(window, "clearInterval");
    const { unmount } = render(<MemoryIndicator />);

    await act(async () => {});
    expect(screen.getByText("Mem —")).toHaveAttribute(
      "title",
      expect.stringContaining("Badge: backend + largest WebContent candidate = — RSS"),
    );

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(screen.getByText("Mem —")).not.toHaveClass("memory-indicator-error");

    unmount();
    expect(clearIntervalSpy).toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(5_000);
    });
    expect(mockGetMemorySnapshot).toHaveBeenCalledTimes(2);
  });
});
