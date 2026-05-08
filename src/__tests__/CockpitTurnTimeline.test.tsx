import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  isHarnessReviewPath,
  getTurnFiles,
  getVisibleTurns,
  CockpitTurnTimeline,
} from "../CockpitTurnTimeline";
import type { CockpitTurn, CockpitTurnFile } from "../types";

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
// getTurnFiles / getVisibleTurns
// ---------------------------------------------------------------------------

function makeTurnFile(path: string, editCount: number): CockpitTurnFile {
  return {
    path,
    firstEditTs: 1000,
    lastEditTs: 2000,
    edits: Array.from({ length: editCount }, (_, i) => ({
      ts: 1000 + i * 100,
      before: `before ${i}`,
      after: `after ${i}`,
    })),
  };
}

function makeTurn(overrides: Partial<CockpitTurn> = {}): CockpitTurn {
  return {
    turnId: "turn-1",
    guiTerminalSessionId: 42,
    startedTs: 1000,
    endedTs: 2000,
    status: "complete",
    promptPreview: null,
    files: {},
    ...overrides,
  };
}

describe("getTurnFiles", () => {
  it("filters out harness paths", () => {
    const turn = makeTurn({
      files: {
        "src/App.tsx": makeTurnFile("/ws/repohub-gui/src/App.tsx", 1),
        "CLAUDE.md": makeTurnFile("/ws/CLAUDE.md", 3),
      },
    });
    const files = getTurnFiles(turn);
    expect(files.length).toBe(1);
    expect(files[0].path).toContain("App.tsx");
  });

  it("sorts by lastEditTs descending", () => {
    const turn = makeTurn({
      files: {
        a: { ...makeTurnFile("/ws/a.ts", 1), lastEditTs: 1000 },
        b: { ...makeTurnFile("/ws/b.ts", 1), lastEditTs: 3000 },
        c: { ...makeTurnFile("/ws/c.ts", 1), lastEditTs: 2000 },
      },
    });
    const files = getTurnFiles(turn);
    expect(files[0].path).toContain("b.ts");
    expect(files[1].path).toContain("c.ts");
    expect(files[2].path).toContain("a.ts");
  });

  it("returns empty for all-harness turn", () => {
    const turn = makeTurn({
      files: {
        "CLAUDE.md": makeTurnFile("/ws/CLAUDE.md", 1),
        "epic.md": makeTurnFile("/ws/epics/E0007/epic.md", 1),
      },
    });
    expect(getTurnFiles(turn)).toHaveLength(0);
  });
});

describe("getVisibleTurns", () => {
  it("filters turns with no reviewable files", () => {
    const turns = [
      makeTurn({
        turnId: "t1",
        files: { "CLAUDE.md": makeTurnFile("/ws/CLAUDE.md", 1) },
      }),
      makeTurn({
        turnId: "t2",
        files: { "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 1) },
      }),
    ];
    const visible = getVisibleTurns(turns);
    expect(visible.length).toBe(1);
    expect(visible[0].turnId).toBe("t2");
  });

  it("filters turns where all files have zero diff edits", () => {
    const turns = [
      makeTurn({
        turnId: "t1",
        files: { "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 0) },
      }),
    ];
    const visible = getVisibleTurns(turns);
    expect(visible).toHaveLength(0);
  });

  it("keeps turns with at least one file having diffs", () => {
    const turns = [
      makeTurn({
        turnId: "t1",
        files: {
          "src/a.ts": makeTurnFile("/ws/src/a.ts", 0),
          "src/b.ts": makeTurnFile("/ws/src/b.ts", 3),
        },
      }),
    ];
    const visible = getVisibleTurns(turns);
    expect(visible).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------
// CockpitTurnTimeline component
// ---------------------------------------------------------------------------

describe("CockpitTurnTimeline", () => {
  it("renders empty state when no turns", () => {
    const { container } = render(
      <CockpitTurnTimeline
        turns={[]}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(container.querySelector(".task-cockpit-timeline-list")).toBeNull();
    expect(screen.getByText("No reviewable turns yet")).toBeDefined();
  });

  it("renders turns with file count", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        files: {
          "src/App.tsx": makeTurnFile("/ws/src/App.tsx", 2),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const title = container.querySelector(".task-cockpit-turn-title");
    expect(title?.textContent).toContain("Turn 1");
    const meta = container.querySelector(".task-cockpit-turn-meta");
    expect(meta?.textContent).toContain("1 file");
  });

  it("renders multiple turns with correct numbering", () => {
    const turns = [
      makeTurn({ turnId: "A" }),
      makeTurn({ turnId: "B" }),
      makeTurn({ turnId: "C" }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot={null}
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const titles = container.querySelectorAll(".task-cockpit-turn-title");
    expect(titles.length).toBe(3);
    expect(titles[0].textContent).toContain("Turn 3");
    expect(titles[1].textContent).toContain("Turn 2");
    expect(titles[2].textContent).toContain("Turn 1");
  });

  it("renders prompt preview when meaningful", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        promptPreview: "Fix the bug in the parser",
        files: {
          "src/parser.ts": makeTurnFile("/ws/src/parser.ts", 1),
        },
      }),
    ];
    render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(screen.getByText("Fix the bug in the parser")).toBeDefined();
  });

  it("hides generic prompt previews", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        promptPreview: "Agent started",
        files: {
          "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 1),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(container.querySelector(".task-cockpit-turn-prompt")).toBeNull();
  });

  it("shows 'live' badge for in-progress turns", () => {
    const turns = [
      makeTurn({
        turnId: "live",
        status: "in_progress",
        files: {
          "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 1),
        },
      }),
    ];
    render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(screen.getByText("live")).toBeDefined();
  });

  it("shows 'done' badge for complete turns", () => {
    const turns = [
      makeTurn({
        turnId: "done",
        status: "complete",
        files: {
          "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 1),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const badge = container.querySelector(".task-cockpit-turn-status");
    expect(badge?.textContent).toBe("done");
  });

  it("shows edit count per file", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        files: {
          "src/big.ts": makeTurnFile("/ws/src/big.ts", 5),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const meta = container.querySelector(".task-cockpit-turn-file-meta");
    expect(meta?.textContent).toContain("5 edits");
  });

  it("calls onSelect when a file is clicked", () => {
    const onSelect = vi.fn();
    const turns = [
      makeTurn({
        turnId: "turn-1",
        files: {
          "src/App.tsx": makeTurnFile("/ws/src/App.tsx", 1),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={onSelect}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const fileButton = container.querySelector(".task-cockpit-turn-file-main");
    expect(fileButton).toBeDefined();
    fileButton!.click();
    expect(onSelect).toHaveBeenCalledWith({ turnId: "turn-1", path: "/ws/src/App.tsx" });
  });

  it("highlights selected file", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        files: {
          "src/App.tsx": makeTurnFile("/ws/src/App.tsx", 1),
          "src/utils.ts": makeTurnFile("/ws/src/utils.ts", 1),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={{ turnId: "turn-1", path: "/ws/src/App.tsx" }}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const selected = container.querySelector(".task-cockpit-turn-file.selected");
    expect(selected?.textContent).toContain("App.tsx");
  });

  it("shows 'touched' label for files with zero edits", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        files: {
          "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 0),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const meta = container.querySelector(".task-cockpit-turn-file-meta");
    expect(meta?.textContent).toContain("touched");
  });

  it("renders reveal file buttons", () => {
    const turns = [
      makeTurn({
        turnId: "turn-1",
        files: {
          "src/foo.ts": makeTurnFile("/ws/src/foo.ts", 1),
        },
      }),
    ];
    const { container } = render(
      <CockpitTurnTimeline
        turns={turns}
        selected={null}
        workspaceRoot="/ws"
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const revealButtons = container.querySelectorAll('button[title="Reveal file"]');
    expect(revealButtons.length).toBe(1);
  });
});
