import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { InlineCommentComposer, type ComposerState } from "../components/InlineCommentComposer";

function makeState(overrides: Partial<ComposerState> = {}): ComposerState {
  return {
    visible: true,
    top: 128,
    lineStart: 12,
    lineEnd: 12,
    body: "",
    editId: null,
    ...overrides,
  };
}

function renderComposer(overrides: Partial<ComposerState> = {}) {
  const props = {
    state: makeState(overrides),
    onSave: vi.fn(),
    onCancel: vi.fn(),
    onDelete: vi.fn(),
  };
  return { ...render(<InlineCommentComposer {...props} />), props };
}

describe("InlineCommentComposer", () => {
  it("renders new-comment label, top positioning, and disabled save for blank text", () => {
    const { container } = renderComposer({ lineStart: 12, lineEnd: 14, top: 96 });

    expect(screen.getByText("L12–14 · new")).toBeDefined();
    expect(container.querySelector<HTMLElement>(".review-composer-overlay")?.style.top).toBe(
      "96px",
    );
    expect(screen.getByText("Save")).toBeDisabled();
    expect(screen.queryByText("Delete")).toBeNull();
  });

  it("saves new comments and cancels with the button or Escape", () => {
    const { props } = renderComposer();
    const textarea = screen.getByPlaceholderText("Write your review comment...");

    fireEvent.change(textarea, { target: { value: "  Useful note  " } });
    fireEvent.click(screen.getByText("Save"));
    expect(props.onSave).toHaveBeenCalledWith("  Useful note  ");

    fireEvent.click(screen.getByText("Cancel"));
    expect(props.onCancel).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(textarea, { key: "Escape" });
    expect(props.onCancel).toHaveBeenCalledTimes(2);
  });

  it("renders edit mode with existing body, Update label, and Delete callback", () => {
    const { props } = renderComposer({ editId: "comment-1", body: "Existing note" });

    expect(screen.getByText("L12 · edit")).toBeDefined();
    expect(screen.getByDisplayValue("Existing note")).toBeDefined();
    expect(screen.getByText("Update")).not.toBeDisabled();

    fireEvent.change(screen.getByDisplayValue("Existing note"), {
      target: { value: "Updated note" },
    });
    fireEvent.click(screen.getByText("Update"));
    expect(props.onSave).toHaveBeenCalledWith("Updated note");

    fireEvent.click(screen.getByText("Delete"));
    expect(props.onDelete).toHaveBeenCalledTimes(1);
  });

  it("hides Delete when edit mode has no delete callback", () => {
    render(
      <InlineCommentComposer
        state={makeState({ editId: "comment-1" })}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />,
    );

    expect(screen.queryByText("Delete")).toBeNull();
  });
});
