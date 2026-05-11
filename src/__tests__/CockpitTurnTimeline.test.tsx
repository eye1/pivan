import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { CockpitTurnTimeline } from "../components/CockpitTurnTimeline";
import { makeCockpitTurn, makeTurnFile } from "./factories";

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
      makeCockpitTurn({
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
      makeCockpitTurn({ turnId: "A" }),
      makeCockpitTurn({ turnId: "B" }),
      makeCockpitTurn({ turnId: "C" }),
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
      makeCockpitTurn({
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
      makeCockpitTurn({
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
      makeCockpitTurn({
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
      makeCockpitTurn({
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
      makeCockpitTurn({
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
      makeCockpitTurn({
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
    (fileButton as HTMLElement)!.click();
    expect(onSelect).toHaveBeenCalledWith({ turnId: "turn-1", path: "/ws/src/App.tsx" });
  });

  it("highlights selected file", () => {
    const turns = [
      makeCockpitTurn({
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
      makeCockpitTurn({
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
      makeCockpitTurn({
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
