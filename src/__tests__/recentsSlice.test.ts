import { describe, it, expect } from "vitest";
import { recentsSlice, fileOpened } from "../features/editor/state/recentsSlice";
import type { RecentsState } from "../features/editor/state/recentsSlice";

const { reducer } = recentsSlice;

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("recentsSlice — initial state", () => {
  it("has empty entries", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.entries).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// fileOpened
// ---------------------------------------------------------------------------

describe("recentsSlice — fileOpened", () => {
  it("adds a file to empty recents", () => {
    const state = reducer(undefined, fileOpened({ path: "/a/b.md", source: "project" }));
    expect(state.entries).toHaveLength(1);
    expect(state.entries[0]).toMatchObject({ path: "/a/b.md", source: "project" });
    expect(state.entries[0].position).toBeNull();
  });

  it("pushes new file to front", () => {
    let state = reducer(undefined, fileOpened({ path: "/a/first.md", source: "project" }));
    state = reducer(state, fileOpened({ path: "/b/second.md", source: "task-artifact" }));
    expect(state.entries).toHaveLength(2);
    expect(state.entries[0].path).toBe("/b/second.md");
    expect(state.entries[1].path).toBe("/a/first.md");
  });

  it("deduplicates — moves existing file to front", () => {
    let state = reducer(undefined, fileOpened({ path: "/a/first.md", source: "project" }));
    state = reducer(state, fileOpened({ path: "/b/second.md", source: "task-artifact" }));
    state = reducer(state, fileOpened({ path: "/a/first.md", source: "project" }));
    expect(state.entries).toHaveLength(2);
    expect(state.entries[0].path).toBe("/a/first.md");
    expect(state.entries[1].path).toBe("/b/second.md");
  });

  it("gets trimmed at MAX_ENTRIES (20)", () => {
    let state: RecentsState = { entries: [] };
    // Add 25 files
    for (let i = 0; i < 25; i++) {
      state = reducer(
        state,
        fileOpened({ path: `/f${i}.md`, source: i % 2 === 0 ? "project" : "task-artifact" }),
      );
    }
    expect(state.entries).toHaveLength(20);
    // Most recent (f24) should be first, oldest remaining (f5) should be last
    expect(state.entries[0].path).toBe("/f24.md");
    expect(state.entries[19].path).toBe("/f5.md");
  });
});

// ---------------------------------------------------------------------------
// positionSaved
// ---------------------------------------------------------------------------

describe("recentsSlice — positionSaved", () => {
  it("updates the view position for an existing recent file", () => {
    const opened = reducer(undefined, fileOpened({ path: "/a/first.md", source: "project" }));
    const state = reducer(
      opened,
      recentsSlice.actions.positionSaved({
        path: "/a/first.md",
        position: { scrollTop: 42, cursorLine: 7, cursorColumn: 3 },
      }),
    );

    expect(state.entries[0]).toMatchObject({
      path: "/a/first.md",
      position: { scrollTop: 42, cursorLine: 7, cursorColumn: 3 },
    });
  });

  it("does not change entries when saving a position for a missing path", () => {
    const opened = reducer(undefined, fileOpened({ path: "/a/first.md", source: "project" }));
    const state = reducer(
      opened,
      recentsSlice.actions.positionSaved({
        path: "/missing.md",
        position: { scrollTop: 1, cursorLine: 2, cursorColumn: 3 },
      }),
    );

    expect(state).toEqual(opened);
  });
});

// ---------------------------------------------------------------------------
