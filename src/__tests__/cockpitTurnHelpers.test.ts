import { describe, it, expect } from "vitest";
import { isHarnessReviewPath, getTurnFiles, getVisibleTurns } from "../lib/cockpit";
import type { CockpitTurn } from "../types";

// ---------------------------------------------------------------------------
// isHarnessReviewPath
// ---------------------------------------------------------------------------

describe("isHarnessReviewPath", () => {
  it("flags epic paths", () => {
    expect(isHarnessReviewPath("/workspace/epics/E0007/T001/checklist.md")).toBe(true);
  });

  it("flags audit paths", () => {
    expect(isHarnessReviewPath("/workspace/audits/2026-05-07-001.md")).toBe(true);
  });

  it("flags report paths", () => {
    expect(isHarnessReviewPath("/workspace/reports/2026-05-07-001.md")).toBe(true);
  });

  it("flags CLAUDE.md", () => {
    expect(isHarnessReviewPath("/workspace/CLAUDE.md")).toBe(true);
  });

  it("flags README.md", () => {
    expect(isHarnessReviewPath("/workspace/README.md")).toBe(true);
  });

  it("flags repos.md", () => {
    expect(isHarnessReviewPath("/workspace/repos.md")).toBe(true);
  });

  it("flags MEMORY.md", () => {
    expect(isHarnessReviewPath("/workspace/MEMORY.md")).toBe(true);
  });

  it("flags SETUP.md", () => {
    expect(isHarnessReviewPath("/workspace/SETUP.md")).toBe(true);
  });

  it("flags INDEX.md", () => {
    expect(isHarnessReviewPath("/workspace/epics/E0007/INDEX.md")).toBe(true);
  });

  it("flags epic.md", () => {
    expect(isHarnessReviewPath("/workspace/epics/E0007/epic.md")).toBe(true);
  });

  it("flags plan.md", () => {
    expect(isHarnessReviewPath("/workspace/epics/E0007/T001/v1/plan.md")).toBe(true);
  });

  it("flags trace.md", () => {
    expect(isHarnessReviewPath("/workspace/epics/E0007/T001/v1/trace.md")).toBe(true);
  });

  it("does not flag regular source files", () => {
    expect(isHarnessReviewPath("/workspace/repohub-gui/src/App.tsx")).toBe(false);
    expect(isHarnessReviewPath("/workspace/repohub-gui/package.json")).toBe(false);
    expect(isHarnessReviewPath("/workspace/src/utils.ts")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// getTurnFiles
// ---------------------------------------------------------------------------

describe("getTurnFiles", () => {
  it("filters out harness paths", () => {
    const turn: CockpitTurn = {
      turnId: "turn-1",
      cockpitSessionId: 1,
      startedTs: 1000,
      endedTs: 2000,
      status: "complete",
      promptPreview: "fix bug",
      files: {
        "/ws/repohub-gui/src/App.tsx": {
          path: "/ws/repohub-gui/src/App.tsx",
          firstEditTs: 1000,
          lastEditTs: 1100,
          edits: [{ ts: 1000, before: "old", after: "new" }],
        },
        "/ws/CLAUDE.md": {
          path: "/ws/CLAUDE.md",
          firstEditTs: 1000,
          lastEditTs: 1100,
          edits: [{ ts: 1000, before: "", after: "" }],
        },
      },
    };
    const files = getTurnFiles(turn);
    expect(files).toHaveLength(1);
    expect(files[0].path).toContain("App.tsx");
  });

  it("sorts by lastEditTs descending", () => {
    const turn: CockpitTurn = {
      turnId: "turn-1",
      cockpitSessionId: 1,
      startedTs: 1000,
      endedTs: 2000,
      status: "complete",
      promptPreview: null,
      files: {
        "/a.ts": {
          path: "/a.ts",
          firstEditTs: 1000,
          lastEditTs: 1000,
          edits: [{ ts: 1000, before: "x", after: "y" }],
        },
        "/b.ts": {
          path: "/b.ts",
          firstEditTs: 2000,
          lastEditTs: 3000,
          edits: [{ ts: 2000, before: "x", after: "y" }],
        },
        "/c.ts": {
          path: "/c.ts",
          firstEditTs: 1500,
          lastEditTs: 2000,
          edits: [{ ts: 1500, before: "x", after: "y" }],
        },
      },
    };
    const files = getTurnFiles(turn);
    expect(files[0].path).toContain("b.ts"); // 3000
    expect(files[1].path).toContain("c.ts"); // 2000
    expect(files[2].path).toContain("a.ts"); // 1000
  });

  it("returns empty for all-harness turn", () => {
    const turn: CockpitTurn = {
      turnId: "turn-1",
      cockpitSessionId: 1,
      startedTs: 1000,
      endedTs: null,
      status: "in_progress",
      promptPreview: null,
      files: {
        "/ws/CLAUDE.md": {
          path: "/ws/CLAUDE.md",
          firstEditTs: 1000,
          lastEditTs: 1100,
          edits: [{ ts: 1000, before: "", after: "" }],
        },
        "/ws/epics/E0007/epic.md": {
          path: "/ws/epics/E0007/epic.md",
          firstEditTs: 1000,
          lastEditTs: 1100,
          edits: [{ ts: 1000, before: "", after: "" }],
        },
      },
    };
    expect(getTurnFiles(turn)).toHaveLength(0);
  });

  it("returns empty array for turn with no files", () => {
    const turn: CockpitTurn = {
      turnId: "turn-1",
      cockpitSessionId: 1,
      startedTs: 1000,
      endedTs: null,
      status: "in_progress",
      promptPreview: null,
      files: {},
    };
    expect(getTurnFiles(turn)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// getVisibleTurns
// ---------------------------------------------------------------------------

describe("getVisibleTurns", () => {
  it("filters turns with no reviewable files", () => {
    const turns: CockpitTurn[] = [
      {
        turnId: "t1",
        cockpitSessionId: 1,
        startedTs: 1000,
        endedTs: 2000,
        status: "complete",
        promptPreview: null,
        files: {
          "/ws/CLAUDE.md": {
            path: "/ws/CLAUDE.md",
            firstEditTs: 1000,
            lastEditTs: 1100,
            edits: [{ ts: 1000, before: "", after: "" }],
          },
        },
      },
      {
        turnId: "t2",
        cockpitSessionId: 1,
        startedTs: 1000,
        endedTs: 2000,
        status: "complete",
        promptPreview: null,
        files: {
          "/ws/src/foo.ts": {
            path: "/ws/src/foo.ts",
            firstEditTs: 1000,
            lastEditTs: 1100,
            edits: [{ ts: 1000, before: "old", after: "new" }],
          },
        },
      },
    ];
    const visible = getVisibleTurns(turns);
    expect(visible).toHaveLength(1);
    expect(visible[0].turnId).toBe("t2");
  });

  it("keeps turns where files have no diff edits as placeholders", () => {
    const turns: CockpitTurn[] = [
      {
        turnId: "t1",
        cockpitSessionId: 1,
        startedTs: 1000,
        endedTs: 2000,
        status: "complete",
        promptPreview: null,
        files: {
          "/ws/src/foo.ts": {
            path: "/ws/src/foo.ts",
            firstEditTs: 1000,
            lastEditTs: 1100,
            edits: [],
          },
        },
      },
    ];
    const visible = getVisibleTurns(turns);
    expect(visible).toHaveLength(1);
    expect(visible[0].files["/ws/src/foo.ts"].edits).toHaveLength(0);
  });

  it("keeps turns with at least one file having diffs", () => {
    const turns: CockpitTurn[] = [
      {
        turnId: "t1",
        cockpitSessionId: 1,
        startedTs: 1000,
        endedTs: 2000,
        status: "complete",
        promptPreview: null,
        files: {
          "/ws/src/a.ts": {
            path: "/ws/src/a.ts",
            firstEditTs: 1000,
            lastEditTs: 1100,
            edits: [],
          },
          "/ws/src/b.ts": {
            path: "/ws/src/b.ts",
            firstEditTs: 1000,
            lastEditTs: 1100,
            edits: [{ ts: 1000, before: "x", after: "y" }],
          },
        },
      },
    ];
    const visible = getVisibleTurns(turns);
    expect(visible).toHaveLength(1);
  });
});
