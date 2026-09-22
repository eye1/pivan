import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ThinkingLevelPickerModal } from "../features/session-interaction/ui/ThinkingLevelPickerModal";

describe("ThinkingLevelPickerModal", () => {
  it("wraps SelectPickerModal with thinking-level title, filter, selection, and close paths", () => {
    const onSelectLevel = vi.fn();
    const onClose = vi.fn();

    render(
      <ThinkingLevelPickerModal
        title="Default thinking level"
        levels={["low", "Medium", "HIGH"]}
        onSelectLevel={onSelectLevel}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Default thinking level" })).toBeInTheDocument();
    const filter = screen.getByPlaceholderText("Filter thinking levels...");
    fireEvent.change(filter, { target: { value: "MED" } });

    expect(screen.getByText("Medium")).toBeInTheDocument();
    expect(screen.queryByText("low")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText("Medium"));
    expect(onSelectLevel).toHaveBeenCalledWith("Medium");
    expect(onClose).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("shows the empty state after case-insensitive filtering removes all levels", () => {
    render(
      <ThinkingLevelPickerModal
        title="Thinking"
        levels={["low"]}
        onSelectLevel={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText("Filter thinking levels..."), {
      target: { value: "max" },
    });

    expect(screen.getByText('No matches for "max"')).toBeInTheDocument();
    expect(screen.getByText("0 of 1")).toBeInTheDocument();
  });
});
