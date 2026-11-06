import { describe, expect, it } from "vitest";
import { getSessionFiles } from "../features/cockpit/domain/cockpit";
import { makeCockpitTurn } from "./factories/index";

describe("getSessionFiles cockpit projection", () => {
  it("keeps touched-file placeholders out of the Diff panel when no captured diffs exist", () => {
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

    expect(getSessionFiles([hiddenTurn, visibleTurn]).map((file) => file.path)).toEqual([
      "/src/with-diff.ts",
    ]);
  });

  it("retains harness facts in the captured projection before category filtering", () => {
    const harnessTurn = makeCockpitTurn({
      turnId: "turn-harness",
      files: {
        "/workspace/epics/E0007-repohub-gui/T0038-remaining-known-fixes-batch/checklist.md": {
          path: "/workspace/epics/E0007-repohub-gui/T0038-remaining-known-fixes-batch/checklist.md",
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

    expect(getSessionFiles([harnessTurn, codeTurn]).map((file) => file.path)).toEqual([
      "/workspace/repohub-gui/src/App.tsx",
      "/workspace/epics/E0007-repohub-gui/T0038-remaining-known-fixes-batch/checklist.md",
    ]);
  });

  it("retains task-local source-worktree aliases before root harness filters", () => {
    const sourceAliasTurn = makeCockpitTurn({
      turnId: "turn-source-alias",
      files: {
        "/workspace/epics/E0005-pivan/T0827/tmp/source-worktrees/pivan/epics/example/trace.md": {
          path: "/workspace/epics/E0005-pivan/T0827/tmp/source-worktrees/pivan/epics/example/trace.md",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [{ ts: 1001, before: "a", after: "b" }],
        },
      },
    });

    expect(getSessionFiles([sourceAliasTurn]).map((file) => file.path)).toEqual([
      "/workspace/epics/E0005-pivan/T0827/tmp/source-worktrees/pivan/epics/example/trace.md",
    ]);
  });

  it("sorts session files by latest edit while preserving per-file chronological edits", () => {
    const newerTurn = makeCockpitTurn({
      turnId: "turn-newer",
      startedTs: 2000,
      files: {
        "/src/same.ts": {
          path: "/src/same.ts",
          firstEditTs: 2000,
          lastEditTs: 2001,
          edits: [{ ts: 2001, before: "b", after: "c" }],
        },
        "/src/newer.ts": {
          path: "/src/newer.ts",
          firstEditTs: 2100,
          lastEditTs: 2101,
          edits: [{ ts: 2101, before: "x", after: "y" }],
        },
      },
    });
    const olderTurn = makeCockpitTurn({
      turnId: "turn-older",
      startedTs: 1000,
      files: {
        "/src/same.ts": {
          path: "/src/same.ts",
          firstEditTs: 1000,
          lastEditTs: 1001,
          edits: [{ ts: 1001, before: "a", after: "b" }],
        },
      },
    });

    const files = getSessionFiles([newerTurn, olderTurn]);
    expect(files.map((file) => file.path)).toEqual(["/src/newer.ts", "/src/same.ts"]);
    expect(files[1].edits.map((edit) => edit.before)).toEqual(["a", "b"]);
  });
});
