import { afterEach, describe, expect, it, vi } from "vitest";
import { clamp, formatRelativeTime } from "../lib/format";

describe("formatRelativeTime", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns empty string for empty or invalid input", () => {
    expect(formatRelativeTime("")).toBe("");
    expect(formatRelativeTime("not-a-date")).toBe("");
  });

  it("clamps future timestamps to zero seconds", () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date("2026-05-22T22:30:00Z").getTime());
    expect(formatRelativeTime("2026-05-22T22:31:00Z")).toBe("0s");
  });

  it("formats seconds and minutes", () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date("2026-05-22T22:30:00Z").getTime());
    expect(formatRelativeTime("2026-05-22T22:29:42Z")).toBe("18s");
    expect(formatRelativeTime("2026-05-22T22:27:55Z")).toBe("2m 5s");
  });

  it("formats hours, days, and weeks", () => {
    vi.spyOn(Date, "now").mockReturnValue(new Date("2026-05-22T22:30:00Z").getTime());
    expect(formatRelativeTime("2026-05-22T19:09:00Z")).toBe("3h 21m");
    expect(formatRelativeTime("2026-05-20T16:30:00Z")).toBe("2d 6h");
    expect(formatRelativeTime("2026-05-07T22:30:00Z")).toBe("2w 1d");
  });
});

describe("clamp", () => {
  it("returns the minimum when value is too small", () => {
    expect(clamp(-5, 0, 10)).toBe(0);
  });

  it("returns the original value when already in range", () => {
    expect(clamp(5, 0, 10)).toBe(5);
  });

  it("returns the maximum when value is too large", () => {
    expect(clamp(15, 0, 10)).toBe(10);
  });
});
