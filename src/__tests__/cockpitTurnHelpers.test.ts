import { describe, it, expect } from "vitest";
import { canShowAllEdits, getSessionFiles } from "../features/cockpit/domain/cockpit";
import type { CockpitTurn, EditRecord } from "../shared/cockpitFacts";

function makeTurn(turnId: string, files: CockpitTurn["files"]): CockpitTurn {
  return {
    turnId,
    cockpitSessionId: 1,
    startedTs: 1000,
    endedTs: 2000,
    status: "complete",
    promptPreview: null,
    files,
  };
}

function edit(
  ts: number,
  before = "old",
  after = "new",
  extra: Partial<EditRecord> = {},
): EditRecord {
  return { ts, before, after, ...extra };
}

describe("getSessionFiles", () => {
  it("groups all captured facts across turns before category filtering", () => {
    const older = makeTurn("older", {
      "/ws/src/App.tsx": {
        path: "/ws/src/App.tsx",
        firstEditTs: 1000,
        lastEditTs: 1000,
        edits: [edit(1000, "a", "b")],
      },
      "/ws/AGENTS.md": {
        path: "/ws/AGENTS.md",
        firstEditTs: 1000,
        lastEditTs: 1000,
        edits: [edit(1000)],
      },
    });
    const newer = makeTurn("newer", {
      "/ws/src/App.tsx": {
        path: "/ws/src/App.tsx",
        firstEditTs: 2000,
        lastEditTs: 2000,
        edits: [edit(2000, "b", "c")],
      },
      "/ws/src/Other.ts": {
        path: "/ws/src/Other.ts",
        firstEditTs: 2100,
        lastEditTs: 2100,
        edits: [edit(2100, "x", "y")],
      },
    });

    const files = getSessionFiles([newer, older]);
    expect(files.map((file) => file.path)).toEqual([
      "/ws/src/Other.ts",
      "/ws/src/App.tsx",
      "/ws/AGENTS.md",
    ]);
    expect(files[1].edits.map((candidate) => candidate.before)).toEqual(["a", "b"]);
  });

  it("keeps raw source and harness facts independent of their visible category", () => {
    const files = getSessionFiles([
      makeTurn("turn", {
        "/ws/epics/E0007-repohub-gui/T0465/checklist.md": {
          path: "/ws/epics/E0007-repohub-gui/T0465/checklist.md",
          firstEditTs: 1000,
          lastEditTs: 1000,
          edits: [edit(1000)],
        },
        "/ws/repos/km-payment/README.md": {
          path: "/ws/repos/km-payment/README.md",
          firstEditTs: 2000,
          lastEditTs: 2000,
          edits: [edit(2000, "old readme", "new readme")],
        },
        "/ws/repos/_worktrees/repohub-gui/e0007-t0465/epics/demo/trace.md": {
          path: "/ws/repos/_worktrees/repohub-gui/e0007-t0465/epics/demo/trace.md",
          firstEditTs: 3000,
          lastEditTs: 3000,
          edits: [edit(3000, "old trace", "new trace")],
        },
      }),
    ]);

    expect(files.map((file) => file.path)).toEqual([
      "/ws/repos/_worktrees/repohub-gui/e0007-t0465/epics/demo/trace.md",
      "/ws/repos/km-payment/README.md",
      "/ws/epics/E0007-repohub-gui/T0465/checklist.md",
    ]);
  });

  it("retains root documents in raw captured facts", () => {
    const files = getSessionFiles([
      makeTurn("turn", {
        "/ws/README.md": {
          path: "/ws/README.md",
          firstEditTs: 1000,
          lastEditTs: 1000,
          edits: [edit(1000)],
        },
        "/ws/reports/2026-07-02.md": {
          path: "/ws/reports/2026-07-02.md",
          firstEditTs: 1100,
          lastEditTs: 1100,
          edits: [edit(1100)],
        },
        "/ws/src/App.tsx": {
          path: "/ws/src/App.tsx",
          firstEditTs: 1200,
          lastEditTs: 1200,
          edits: [edit(1200, "x", "y")],
        },
      }),
    ]);

    expect(files.map((file) => file.path)).toEqual([
      "/ws/src/App.tsx",
      "/ws/reports/2026-07-02.md",
      "/ws/README.md",
    ]);
  });

  it("keeps write/new/delete/hunk summary flags", () => {
    const files = getSessionFiles([
      makeTurn("turn", {
        "/ws/src/file.ts": {
          path: "/ws/src/file.ts",
          firstEditTs: 1000,
          lastEditTs: 1300,
          edits: [
            edit(1000, "", "new", { toolName: "write" }),
            edit(1100, "new", ""),
            edit(1200, "old", "new", {
              source: "pi-rpc-tool-result-diff",
              hunks: [
                {
                  path: "/ws/src/file.ts",
                  beforeStartLine: 1,
                  beforeEndLine: 1,
                  afterStartLine: 1,
                  afterEndLine: 1,
                  oldText: "old",
                  newText: "new",
                },
              ],
            }),
          ],
        },
      }),
    ]);

    expect(files[0]).toMatchObject({
      hasWrite: true,
      hasNewFile: true,
      hasDelete: true,
      hunkCount: 1,
    });
  });
});

describe("canShowAllEdits", () => {
  it("allows continuous full-file edit chains", () => {
    expect(canShowAllEdits([edit(1, "a", "b"), edit(2, "b", "c")])).toBe(true);
  });

  it("rejects hunk-only and discontinuous edit chains", () => {
    expect(
      canShowAllEdits([
        edit(1, "a", "b"),
        edit(2, "b", "c", { source: "pi-rpc-tool-result-diff" }),
      ]),
    ).toBe(false);
    expect(canShowAllEdits([edit(1, "a", "b"), edit(2, "x", "c")])).toBe(false);
  });
});
