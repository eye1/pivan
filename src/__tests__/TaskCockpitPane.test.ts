import { describe, expect, it } from "vitest";
import { getAllTurnFiles, getVisibleTurns, isHarnessReviewPath } from "../lib/cockpit";
import { makeCockpitTurn } from "./factories";

describe("getVisibleTurns", () => {
  it("filters out turns whose files have no captured diffs", () => {
    const hiddenTurn = makeCockpitTurn({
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
    const visibleTurn = makeCockpitTurn({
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
    const harnessTurn = makeCockpitTurn({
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
    const codeTurn = makeCockpitTurn({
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

    expect(
      isHarnessReviewPath(
        harnessTurn.files[
          "/workspace/epics/E0007-repohub-gui/T038-remaining-known-fixes-batch/checklist.md"
        ]!.path,
      ),
    ).toBe(true);
    expect(getVisibleTurns([harnessTurn, codeTurn]).map((turn) => turn.turnId)).toEqual([
      "turn-code",
    ]);
    expect(getAllTurnFiles(harnessTurn).map((file) => file.path)).toEqual([
      "/workspace/epics/E0007-repohub-gui/T038-remaining-known-fixes-batch/checklist.md",
    ]);
  });

  it("keeps turn order for reviewable turns", () => {
    const newerVisibleTurn = makeCockpitTurn({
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
    const hiddenTurn = makeCockpitTurn({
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
    const olderVisibleTurn = makeCockpitTurn({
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

    expect(
      getVisibleTurns([newerVisibleTurn, hiddenTurn, olderVisibleTurn]).map((turn) => turn.turnId),
    ).toEqual(["turn-newer", "turn-older"]);
  });
});
