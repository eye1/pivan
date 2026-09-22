import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SelectPickerModal } from "../features/session-interaction/ui/PiSelectPickerModal";
import { installScrollIntoViewMock } from "./test-utils";

describe("SelectPickerModal", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    installScrollIntoViewMock();
  });

  it("filters items and selects by click", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <SelectPickerModal
        title="Pick"
        items={["Alpha", "Beta"]}
        filterPlaceholder="Filter..."
        renderItem={(item) => <span>{String(item)}</span>}
        filterMatch={(item, q) => String(item).toLowerCase().includes(q)}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Pick" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Filter Pick" })).toBeTruthy();
    expect(screen.getByRole("listbox", { name: "Pick options" })).toBeTruthy();
    const actionRow = screen.getByRole("button", { name: "Cancel" }).closest(".modal-actions");
    expect(actionRow).toBeTruthy();
    expect(actionRow?.querySelector(".modal-actions-meta")?.textContent).toBe("2 of 2");

    vi.runAllTimers();
    fireEvent.change(screen.getByPlaceholderText("Filter..."), { target: { value: "be" } });
    expect(screen.getByText("Beta")).toBeTruthy();
    expect(screen.queryByText("Alpha")).toBeNull();

    fireEvent.click(screen.getByText("Beta"));
    expect(onSelect).toHaveBeenCalledWith("Beta");
    expect(onClose).toHaveBeenCalled();
  });

  it("supports keyboard navigation and empty-state rendering", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    render(
      <SelectPickerModal
        title="Pick"
        items={["Alpha", "Beta"]}
        filterPlaceholder="Filter..."
        renderItem={(item) => <span>{String(item)}</span>}
        filterMatch={(item, q) => String(item).toLowerCase().includes(q)}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    vi.runAllTimers();
    const input = screen.getByPlaceholderText("Filter...");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getByRole("option", { name: "Alpha" }).getAttribute("aria-selected")).toBe(
      "true",
    );
    fireEvent.keyDown(screen.getByText("Alpha").closest("button")!, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith("Alpha");

    fireEvent.change(input, { target: { value: "zzz" } });
    expect(screen.getByText('No matches for "zzz"')).toBeTruthy();
  });

  it("closes on escape and backdrop click", () => {
    const onSelect = vi.fn();
    const onClose = vi.fn();
    const { container } = render(
      <SelectPickerModal
        title="Pick"
        items={["Alpha"]}
        filterPlaceholder="Filter..."
        renderItem={(item) => <span>{String(item)}</span>}
        filterMatch={(item, q) => String(item).toLowerCase().includes(q)}
        onSelect={onSelect}
        onClose={onClose}
      />,
    );

    vi.runAllTimers();
    fireEvent.keyDown(screen.getByPlaceholderText("Filter..."), { key: "Escape" });
    fireEvent.click(container.querySelector(".modal-backdrop")!);
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
