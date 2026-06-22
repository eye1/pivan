import { describe, it, expect } from "vitest";
import { canShowAllEdits, getSessionFiles } from "../lib/cockpit";
import type { CockpitTurn, EditRecord } from "../types";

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
  it("filters harness paths and groups same-file edits across turns", () => {
    const older = makeTurn("older", {
      "/ws/src/App.tsx": {
        path: "/ws/src/App.tsx",
        firstEditTs: 1000,
        lastEditTs: 1000,
        edits: [edit(1000, "a", "b")],
      },
      "/ws/CLAUDE.md": {
        path: "/ws/CLAUDE.md",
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
    expect(files.map((file) => file.path)).toEqual(["/ws/src/Other.ts", "/ws/src/App.tsx"]);
    expect(files[1].edits.map((candidate) => candidate.before)).toEqual(["a", "b"]);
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
