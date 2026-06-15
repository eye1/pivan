import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReviewPanel } from "../components/ReviewPanel";
import type { CockpitTurn, ReviewComment } from "../types";

function makeTurn(overrides: Partial<CockpitTurn> = {}): CockpitTurn {
  return {
    turnId: "turn-1",
    cockpitSessionId: 7,
    startedTs: Date.parse("2026-06-15T20:00:00Z"),
    endedTs: Date.parse("2026-06-15T20:01:00Z"),
    status: "complete",
    promptPreview: "Review this diff",
    files: {},
    ...overrides,
  };
}

function makeComment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: "comment-1",
    turnId: "turn-1",
    filePath: "/ws/src/App.tsx",
    lineStart: 20,
    lineEnd: 20,
    body: "Tighten this branch",
    createdTs: 1,
    updatedTs: 1,
    ...overrides,
  };
}

function renderPanel(overrides: Partial<React.ComponentProps<typeof ReviewPanel>> = {}) {
  const props: React.ComponentProps<typeof ReviewPanel> = {
    comments: [],
    turns: [makeTurn()],
    cockpitDiffSelection: { turnId: "turn-1", path: "/ws/src/App.tsx" },
    overallBody: "",
    onSetOverallBody: vi.fn(),
    onUpdateComment: vi.fn(),
    onDeleteComment: vi.fn(),
    onSubmitReview: vi.fn(),
    onNavigateToComment: vi.fn(),
    liveCockpitSessionId: 7,
    ...overrides,
  };
  return { ...render(<ReviewPanel {...props} />), props };
}

describe("ReviewPanel", () => {
  it("shows the empty guidance until a turn is selected", () => {
    renderPanel({ cockpitDiffSelection: null });

    expect(screen.getByText(/Select a turn in the timeline/)).toBeDefined();
    expect(screen.queryByText("Overall")).toBeNull();
  });

  it("groups inline comments by file and sorts comments by line", () => {
    renderPanel({
      comments: [
        makeComment({ id: "b", filePath: "/ws/src/zeta.ts", lineStart: 30, body: "zeta" }),
        makeComment({ id: "a2", filePath: "/ws/src/App.tsx", lineStart: 50, body: "later" }),
        makeComment({ id: "a1", filePath: "/ws/src/App.tsx", lineStart: 10, body: "earlier" }),
        makeComment({ id: "overall", filePath: null, lineStart: null, body: "ignored overall" }),
      ],
    });

    expect(screen.getByText("💬 Review (3)")).toBeDefined();
    expect(screen.getByText("App.tsx")).toBeDefined();
    expect(screen.getByText("zeta.ts")).toBeDefined();

    const appGroup = screen.getByText("App.tsx").closest(".review-panel-file-group") as HTMLElement;
    const rows = within(appGroup).getAllByText(/earlier|later/);
    expect(rows.map((row) => row.textContent)).toEqual(["earlier", "later"]);
  });

  it("navigates, edits, saves, cancels, and deletes inline comments", () => {
    const onNavigateToComment = vi.fn();
    const onUpdateComment = vi.fn();
    const onDeleteComment = vi.fn();
    renderPanel({
      comments: [makeComment()],
      onNavigateToComment,
      onUpdateComment,
      onDeleteComment,
    });

    fireEvent.click(screen.getByTitle("Navigate to this line"));
    expect(onNavigateToComment).toHaveBeenCalledWith("/ws/src/App.tsx", 20);

    fireEvent.click(screen.getByText("edit"));
    const editArea = screen.getByDisplayValue("Tighten this branch");
    fireEvent.change(editArea, { target: { value: "Updated comment" } });
    fireEvent.click(screen.getByText("Save"));
    expect(onUpdateComment).toHaveBeenCalledWith("comment-1", "Updated comment");

    fireEvent.click(screen.getByText("edit"));
    fireEvent.keyDown(screen.getByDisplayValue("Tighten this branch"), { key: "Escape" });
    expect(screen.queryByDisplayValue("Tighten this branch")).toBeNull();

    fireEvent.click(screen.getByText("del"));
    expect(onDeleteComment).toHaveBeenCalledWith("comment-1");
  });

  it("disables edit save for blank bodies", () => {
    renderPanel({ comments: [makeComment()] });

    fireEvent.click(screen.getByText("edit"));
    fireEvent.change(screen.getByDisplayValue("Tighten this branch"), { target: { value: "   " } });

    expect(screen.getByText("Save")).toBeDisabled();
  });

  it("submits trimmed overall text and clears the draft", () => {
    const onSubmitReview = vi.fn();
    const onSetOverallBody = vi.fn();
    renderPanel({
      overallBody: "  Looks good overall  ",
      onSubmitReview,
      onSetOverallBody,
    });

    fireEvent.click(screen.getByText("Submit Review →"));

    expect(onSubmitReview).toHaveBeenCalledWith("Looks good overall");
    expect(onSetOverallBody).toHaveBeenCalledWith("");
  });

  it("guards submit while empty, while the turn is in progress, or without a live session", () => {
    const { rerender, props } = renderPanel();

    expect(screen.getByText("Submit Review →")).toBeDisabled();

    rerender(
      <ReviewPanel {...props} overallBody="Ready" turns={[makeTurn({ status: "in_progress" })]} />,
    );
    expect(screen.getByText("Wait — agent still working")).toBeDefined();
    expect(screen.getByText("Submit Review →")).toBeDisabled();

    rerender(<ReviewPanel {...props} overallBody="Ready" liveCockpitSessionId={null} />);
    expect(screen.getByText("No live Pi session — focus a Pi session first.")).toBeDefined();
    expect(screen.getByText("Submit Review →")).toBeDisabled();
  });

  it("enables submit for inline comments and includes their count", () => {
    const onSubmitReview = vi.fn();
    renderPanel({ comments: [makeComment()], onSubmitReview });

    const submit = screen.getByText("Submit Review (1) →");
    expect(submit).not.toBeDisabled();
    fireEvent.click(submit);
    expect(onSubmitReview).toHaveBeenCalledWith("");
  });
});
