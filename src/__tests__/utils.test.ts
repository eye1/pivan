import { afterEach, describe, expect, it, vi } from "vitest";
import { relativeTime, workspaceRelativePath } from "../utils";

afterEach(() => {
  vi.useRealTimers();
});

describe("relativeTime", () => {
  it("formats just-now, second, minute, and hour boundaries", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_700_000_000_000);

    expect(relativeTime(1_700_000_000_000 - 4_000)).toBe("just now");
    expect(relativeTime(1_700_000_000_000 - 5_000)).toBe("5s ago");
    expect(relativeTime(1_700_000_000_000 - 59_000)).toBe("59s ago");
    expect(relativeTime(1_700_000_000_000 - 60_000)).toBe("1m ago");
    expect(relativeTime(1_700_000_000_000 - 59 * 60_000)).toBe("59m ago");
    expect(relativeTime(1_700_000_000_000 - 60 * 60_000)).toBe("1h ago");
  });
});

describe("workspaceRelativePath", () => {
  it("returns workspace-relative paths when inside the root", () => {
    expect(workspaceRelativePath("/ws/epics/E0001/T0001/checklist.md", "/ws")).toBe(
      "epics/E0001/T0001/checklist.md",
    );
  });

  it("returns the original path at the root, outside the root, sibling prefixes, and null root", () => {
    expect(workspaceRelativePath("/ws", "/ws")).toBe("/ws");
    expect(workspaceRelativePath("/other/file.md", "/ws")).toBe("/other/file.md");
    expect(workspaceRelativePath("/workspace2/file.md", "/workspace")).toBe("/workspace2/file.md");
    expect(workspaceRelativePath("/workspace/file.md", null)).toBe("/workspace/file.md");
  });
});
