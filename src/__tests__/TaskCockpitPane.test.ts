import { describe, expect, it } from "vitest";
import { getVisibleTurns, isHarnessReviewPath } from "../CockpitTurnTimeline";
import { cockpitDiffKey, cockpitDiffModelPaths } from "../CockpitDiffPane";
import type { CockpitTurn } from "../types";

function makeTurn(overrides: Partial<CockpitTurn> = {}): CockpitTurn {
  return {
    turnId: "turn-1",
    guiTerminalSessionId: 1,
    startedTs: 1000,
    endedTs: 2000,
    status: "complete",
    promptPreview: null,
    files: {},
    ...overrides,
  };
}

describe("getVisibleTurns", () => {
  it("filters out turns whose files have no captured diffs", () => {
    const hiddenTurn = makeTurn({
      turnId: "turn-hidden",
      files: {
        "/src/no-diff.ts": {
          path: "/src/no-diff.ts",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [],
        },
      },
    });
    const visibleTurn = makeTurn({
      turnId: "turn-visible",
      files: {
        "/src/with-diff.ts": {
          path: "/src/with-diff.ts",
          firstEditTs: 1002,
          lastEditTs: 1003,
          edits: [{ ts: 1003, before: "a", after: "b" }],
        },
      },
    });

    expect(getVisibleTurns([hiddenTurn, visibleTurn])).toEqual([visibleTurn]);
  });

  it("filters harness/task-management files out of reviewable turns", () => {
    const harnessTurn = makeTurn({
      turnId: "turn-harness",
      files: {
        "/workspace/epics/E0007-repohub-gui/T038-remaining-known-fixes-batch/checklist.md": {
          path: "/workspace/epics/E0007-repohub-gui/T038-remaining-known-fixes-batch/checklist.md",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [{ ts: 1001, before: "a", after: "b" }],
        },
      },
    });
    const codeTurn = makeTurn({
      turnId: "turn-code",
      files: {
        "/workspace/repohub-gui/src/App.tsx": {
          path: "/workspace/repohub-gui/src/App.tsx",
          firstEditTs: 1002,
          lastEditTs: 1003,
          edits: [{ ts: 1003, before: "x", after: "y" }],
        },
      },
    });

    expect(isHarnessReviewPath(harnessTurn.files["/workspace/epics/E0007-repohub-gui/T038-remaining-known-fixes-batch/checklist.md"]!.path)).toBe(true);
    expect(getVisibleTurns([harnessTurn, codeTurn]).map((turn) => turn.turnId)).toEqual(["turn-code"]);
  });

  it("keeps turn order for reviewable turns", () => {
    const newerVisibleTurn = makeTurn({
      turnId: "turn-newer",
      startedTs: 2000,
      files: {
        "/src/newer.ts": {
          path: "/src/newer.ts",
          firstEditTs: 2000,
          lastEditTs: 2001,
          edits: [{ ts: 2001, before: "x", after: "y" }],
        },
      },
    });
    const hiddenTurn = makeTurn({
      turnId: "turn-hidden",
      startedTs: 1500,
      files: {
        "/src/no-diff.ts": {
          path: "/src/no-diff.ts",
          firstEditTs: 1500,
          lastEditTs: 1501,
          edits: [],
        },
      },
    });
    const olderVisibleTurn = makeTurn({
      turnId: "turn-older",
      startedTs: 1000,
      files: {
        "/src/older.ts": {
          path: "/src/older.ts",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [{ ts: 1001, before: "m", after: "n" }],
        },
      },
    });

    expect(getVisibleTurns([newerVisibleTurn, hiddenTurn, olderVisibleTurn]).map((turn) => turn.turnId)).toEqual([
      "turn-newer",
      "turn-older",
    ]);
  });
});

// ---------------------------------------------------------------------------
// cockpitDiffKey — diff model isolation (T039 regression guard)
//
// The DiffEditor key must change whenever turnId, editIdx, or path changes.
// If it stays stable when content changes, Monaco reuses the stale model
// and hideUnchangedRegions stays expanded — the whole-file regression.
// ---------------------------------------------------------------------------

describe("cockpitDiffKey", () => {
  it("is stable for identical inputs", () => {
    expect(cockpitDiffKey("t1", 0, "/src/App.tsx")).toBe(cockpitDiffKey("t1", 0, "/src/App.tsx"));
  });

  it("changes when turnId changes", () => {
    expect(cockpitDiffKey("t1", 0, "/src/App.tsx")).not.toBe(cockpitDiffKey("t2", 0, "/src/App.tsx"));
  });

  it("changes when editIdx changes", () => {
    expect(cockpitDiffKey("t1", 0, "/src/App.tsx")).not.toBe(cockpitDiffKey("t1", 1, "/src/App.tsx"));
  });

  it("changes when editIdx switches to total", () => {
    expect(cockpitDiffKey("t1", 0, "/src/App.tsx")).not.toBe(cockpitDiffKey("t1", "total", "/src/App.tsx"));
  });

  it("changes when path changes", () => {
    expect(cockpitDiffKey("t1", 0, "/src/App.tsx")).not.toBe(cockpitDiffKey("t1", 0, "/src/Sidebar.tsx"));
  });

  it("all three dimensions are distinct", () => {
    const keys = new Set([
      cockpitDiffKey("t1", 0, "/a.ts"),
      cockpitDiffKey("t2", 0, "/a.ts"),
      cockpitDiffKey("t1", 1, "/a.ts"),
      cockpitDiffKey("t1", "total", "/a.ts"),
      cockpitDiffKey("t1", 0, "/b.ts"),
    ]);
    expect(keys.size).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// cockpitDiffModelPaths — original and modified use different URIs
//
// If both sides share a URI, Monaco merges their view state and one side's
// expanded regions bleed into the other — causing the whole-file regression.
// ---------------------------------------------------------------------------

describe("cockpitDiffModelPaths", () => {
  it("originalModelPath and modifiedModelPath are different", () => {
    const { originalModelPath, modifiedModelPath } = cockpitDiffModelPaths("t1", 0, "/src/App.tsx");
    expect(originalModelPath).not.toBe(modifiedModelPath);
  });

  it("paths change when turnId changes", () => {
    const a = cockpitDiffModelPaths("t1", 0, "/src/App.tsx");
    const b = cockpitDiffModelPaths("t2", 0, "/src/App.tsx");
    expect(a.originalModelPath).not.toBe(b.originalModelPath);
    expect(a.modifiedModelPath).not.toBe(b.modifiedModelPath);
  });

  it("paths change when editIdx changes", () => {
    const a = cockpitDiffModelPaths("t1", 0, "/src/App.tsx");
    const b = cockpitDiffModelPaths("t1", 1, "/src/App.tsx");
    expect(a.originalModelPath).not.toBe(b.originalModelPath);
    expect(a.modifiedModelPath).not.toBe(b.modifiedModelPath);
  });

  it("paths change when path changes", () => {
    const a = cockpitDiffModelPaths("t1", 0, "/src/App.tsx");
    const b = cockpitDiffModelPaths("t1", 0, "/src/Sidebar.tsx");
    expect(a.originalModelPath).not.toBe(b.originalModelPath);
    expect(a.modifiedModelPath).not.toBe(b.modifiedModelPath);
  });

  it("key matches model path dimensions — all three change together", () => {
    const key1 = cockpitDiffKey("t1", 0, "/a.ts");
    const key2 = cockpitDiffKey("t1", 1, "/a.ts");
    const paths1 = cockpitDiffModelPaths("t1", 0, "/a.ts");
    const paths2 = cockpitDiffModelPaths("t1", 1, "/a.ts");
    expect(key1).not.toBe(key2);
    expect(paths1.modifiedModelPath).not.toBe(paths2.modifiedModelPath);
  });
});
