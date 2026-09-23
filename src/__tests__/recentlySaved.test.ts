import { afterEach, describe, expect, it, vi } from "vitest";

async function loadRecentlySaved() {
  vi.resetModules();
  return import("../features/editor/saveEcho");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("recentlySaved", () => {
  it("marks a saved path during the grace window and expires it", async () => {
    vi.useFakeTimers();
    const { noteFileSaved, wasRecentlySaved } = await loadRecentlySaved();

    noteFileSaved("/workspace/file.md");
    expect(wasRecentlySaved("/workspace/file.md")).toBe(true);

    vi.advanceTimersByTime(1_999);
    expect(wasRecentlySaved("/workspace/file.md")).toBe(true);

    vi.advanceTimersByTime(1);
    expect(wasRecentlySaved("/workspace/file.md")).toBe(false);
  });

  it("forgets saved paths and clears their expiry timer", async () => {
    vi.useFakeTimers();
    const { noteFileSaved, forgetFileSaved, wasRecentlySaved } = await loadRecentlySaved();

    noteFileSaved("/workspace/file.md");
    forgetFileSaved("/workspace/file.md");
    vi.advanceTimersByTime(2_000);

    expect(wasRecentlySaved("/workspace/file.md")).toBe(false);
  });

  it("resets the expiry timer for repeated saves and keeps independent paths", async () => {
    vi.useFakeTimers();
    const { noteFileSaved, wasRecentlySaved } = await loadRecentlySaved();

    noteFileSaved("/workspace/a.md");
    noteFileSaved("/workspace/b.md");
    vi.advanceTimersByTime(1_500);
    noteFileSaved("/workspace/a.md");
    vi.advanceTimersByTime(500);

    expect(wasRecentlySaved("/workspace/a.md")).toBe(true);
    expect(wasRecentlySaved("/workspace/b.md")).toBe(false);

    vi.advanceTimersByTime(1_500);
    expect(wasRecentlySaved("/workspace/a.md")).toBe(false);
  });
});
