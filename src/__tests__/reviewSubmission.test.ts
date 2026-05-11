import { describe, it, expect, vi } from "vitest";
import { formatReviewMessage } from "../lib/reviewSubmission";
import type { CockpitTurn, ReviewComment } from "../types";

// Mock workspaceRelativePath
vi.mock("../utils", () => ({
  workspaceRelativePath: (path: string, _root: string) => path.replace("/ws/", ""),
}));

function makeTurn(overrides: Partial<CockpitTurn> = {}): CockpitTurn {
  return {
    turnId: "turn-1",
    guiTerminalSessionId: 1,
    startedTs: 1000000,
    endedTs: 1001000,
    status: "complete",
    promptPreview: "Fix the bug in App.tsx",
    files: {},
    ...overrides,
  };
}

function makeComment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: "rc-1",
    turnId: "turn-1",
    filePath: "/ws/src/App.tsx",
    lineStart: 42,
    lineEnd: 44,
    body: "Fix this bug",
    createdTs: 1000,
    updatedTs: 1000,
    ...overrides,
  };
}

describe("formatReviewMessage", () => {
  it("includes context with turn time and prompt preview", () => {
    const turn = makeTurn({ startedTs: 1000000, promptPreview: "Fix the bug" });
    const result = formatReviewMessage(turn, [], "/ws");
    expect(result).toContain("code review feedback");
    expect(result).toContain('"Fix the bug"');
  });

  it("filters out 'agent started' as noise prompt", () => {
    const turn = makeTurn({ promptPreview: "agent started" });
    const result = formatReviewMessage(turn, [], "/ws");
    expect(result).toContain("you changed some files");
    expect(result).not.toContain("agent started");
  });

  it("falls back to generic context when prompt is null", () => {
    const turn = makeTurn({ promptPreview: null });
    const result = formatReviewMessage(turn, [], "/ws");
    expect(result).toContain("you changed some files");
    expect(result).not.toContain("prompt");
  });

  it("includes overall body when passed as parameter", () => {
    const turn = makeTurn();
    const result = formatReviewMessage(turn, [], "/ws", "Looks great overall!");
    expect(result).toContain("Overall:");
    expect(result).toContain("Looks great overall!");
  });

  it("omits overall section when overallBody is empty", () => {
    const turn = makeTurn();
    const result = formatReviewMessage(turn, [], "/ws", "   ");
    expect(result).not.toContain("Overall:");
  });

  it("groups comments by file", () => {
    const turn = makeTurn();
    const comments = [
      makeComment({
        id: "1",
        filePath: "/ws/src/App.tsx",
        lineStart: 42,
        lineEnd: 42,
        body: "Fix App",
      }),
      makeComment({
        id: "2",
        filePath: "/ws/src/lib.rs",
        lineStart: 120,
        lineEnd: 120,
        body: "Fix lib",
      }),
    ];
    const result = formatReviewMessage(turn, comments, "/ws");
    expect(result).toContain("src/App.tsx");
    expect(result).toContain("src/lib.rs");
    expect(result).toContain("L42:");
    expect(result).toContain("L120:");
  });

  it("sorts comments by lineStart within each file", () => {
    const turn = makeTurn();
    const comments = [
      makeComment({
        id: "1",
        filePath: "/ws/src/App.tsx",
        lineStart: 100,
        lineEnd: 100,
        body: "later",
      }),
      makeComment({
        id: "2",
        filePath: "/ws/src/App.tsx",
        lineStart: 10,
        lineEnd: 10,
        body: "earlier",
      }),
    ];
    const result = formatReviewMessage(turn, comments, "/ws");
    const earlierPos = result.indexOf("L10:");
    const laterPos = result.indexOf("L100:");
    expect(earlierPos).toBeLessThan(laterPos);
  });

  it("formats single-line L labels", () => {
    const turn = makeTurn();
    const comments = [
      makeComment({
        id: "1",
        filePath: "/ws/src/App.tsx",
        lineStart: 42,
        lineEnd: 42,
        body: "Single",
      }),
    ];
    const result = formatReviewMessage(turn, comments, "/ws");
    expect(result).toContain("L42:");
  });

  it("does not show range dashes (single-line only)", () => {
    const turn = makeTurn();
    const comments = [
      makeComment({
        id: "1",
        filePath: "/ws/src/App.tsx",
        lineStart: 42,
        lineEnd: 50,
        body: "Range",
      }),
    ];
    const result = formatReviewMessage(turn, comments, "/ws");
    // Range not supported — only lineStart is shown
    expect(result).toContain("L42:");
    expect(result).not.toContain("L42-50");
  });

  it("handles overall-only (no inline comments)", () => {
    const turn = makeTurn();
    const result = formatReviewMessage(turn, [], "/ws", "All good!");
    expect(result).toContain("Overall:");
    expect(result).toContain("All good!");
  });

  it("uses workspace-relative paths", () => {
    const turn = makeTurn();
    const comments = [
      makeComment({ filePath: "/ws/deep/nested/Component.tsx", lineStart: 1, body: "Fix" }),
    ];
    const result = formatReviewMessage(turn, comments, "/ws");
    expect(result).toContain("deep/nested/Component.tsx");
    expect(result).not.toContain("/ws/deep");
  });

  it("handles multi-line comment bodies", () => {
    const turn = makeTurn();
    const comments = [
      makeComment({
        id: "1",
        filePath: "/ws/src/App.tsx",
        lineStart: 42,
        body: "Line 1\nLine 2\nLine 3",
      }),
    ];
    const result = formatReviewMessage(turn, comments, "/ws");
    expect(result).toContain("Line 1");
    expect(result).toContain("Line 2");
    expect(result).toContain("Line 3");
  });

  it("handles empty comments array", () => {
    const turn = makeTurn();
    const result = formatReviewMessage(turn, [], "/ws");
    expect(result).toContain("code review feedback");
    expect(result).not.toContain("Overall:");
  });

  it("ends with trailing newline", () => {
    const turn = makeTurn();
    const result = formatReviewMessage(turn, [], "/ws");
    expect(result.endsWith("\n")).toBe(true);
  });

  it("handles turn with empty prompt preview", () => {
    const turn = makeTurn({ promptPreview: "" });
    const result = formatReviewMessage(turn, [], "/ws");
    expect(result).toContain("you changed some files");
    expect(result).not.toContain("agent started");
  });
});
