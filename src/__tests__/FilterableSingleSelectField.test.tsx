import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FilterableSingleSelectField } from "../features/session-launch/ui/FilterableSingleSelectField";
import { installScrollIntoViewMock } from "./test-utils";

type Option = {
  id: string;
  label: string;
  filterText: string;
};

const OPTIONS: Option[] = [
  { id: "general", label: "General task (no template)", filterText: "general default" },
  { id: "docs", label: "improve documentation", filterText: "docs documentation" },
  { id: "friction", label: "friction scan", filterText: "friction scan" },
];

type FieldProps = {
  label: string;
  items: readonly Option[];
  selectedKey: string;
  getKey: (option: Option) => string;
  getLabel: (option: Option) => string;
  getFilterText: (option: Option) => string;
  getOptionClassName: (option: Option) => string | undefined;
  onChange: (option: Option) => void;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  emptyText: string;
  noMatchesText: string;
};

function renderField(props: Partial<FieldProps> = {}) {
  const onChange = vi.fn();
  const onOpenChange = vi.fn();
  render(
    <div>
      <button type="button">Outside target</button>
      <FilterableSingleSelectField<Option>
        label="Task type"
        items={OPTIONS}
        selectedKey="general"
        getKey={(option) => option.id}
        getLabel={(option) => option.label}
        getFilterText={(option) => option.filterText}
        onChange={onChange}
        onOpenChange={onOpenChange}
        noMatchesText="No task types match the current filter."
        {...props}
      />
    </div>,
  );
  return { onChange, onOpenChange };
}

describe("FilterableSingleSelectField", () => {
  beforeEach(() => {
    installScrollIntoViewMock();
  });

  it("renders compactly while closed and filters/selects in a non-flow listbox", async () => {
    const { onChange } = renderField();
    const input = screen.getByRole("combobox", { name: "Task type" });

    expect(input).toHaveValue("General task (no template)");
    expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull();

    fireEvent.click(input);
    const listbox = await screen.findByRole("listbox", { name: "Task type options" });
    expect(listbox).toHaveClass("filterable-single-select-list");
    expect(within(listbox).getByRole("option", { name: "improve documentation" }).className).toBe(
      "filterable-single-select-option",
    );

    fireEvent.change(input, { target: { value: "documentation" } });
    expect(within(listbox).getByRole("option", { name: "improve documentation" })).toBeTruthy();
    expect(within(listbox).queryByRole("option", { name: "friction scan" })).toBeNull();

    fireEvent.change(input, { target: { value: "zzzz" } });
    expect(within(listbox).getByText("No task types match the current filter.")).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: "docs" } });
    fireEvent.click(within(listbox).getByRole("option", { name: "improve documentation" }));

    expect(onChange).toHaveBeenCalledWith(OPTIONS[1]);
    await waitFor(() =>
      expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull(),
    );
  });

  it("supports keyboard opening, selection, Escape dismissal, and outside dismissal", async () => {
    const { onChange, onOpenChange } = renderField();
    const input = screen.getByRole("combobox", { name: "Task type" });

    fireEvent.keyDown(input, { key: "d" });
    let listbox = await screen.findByRole("listbox", { name: "Task type options" });
    expect(input).toHaveValue("d");
    expect(within(listbox).getByRole("option", { name: "improve documentation" })).toBeTruthy();

    fireEvent.keyDown(input, { key: "ArrowDown" });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(OPTIONS[1]);
    await waitFor(() =>
      expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull(),
    );

    fireEvent.click(input);
    listbox = await screen.findByRole("listbox", { name: "Task type options" });
    fireEvent.keyDown(input, { key: "Escape" });
    await waitFor(() => expect(listbox).not.toBeInTheDocument());

    fireEvent.click(input);
    await screen.findByRole("listbox", { name: "Task type options" });
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside target" }));
    await waitFor(() =>
      expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull(),
    );
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("adds optional row presentation without changing the input or interaction classes", () => {
    const { onChange } = renderField({
      selectedKey: "docs",
      getOptionClassName: (option) => (option.id === "docs" ? "custom-option" : undefined),
    });
    const input = screen.getByRole("combobox", { name: "Task type" });
    fireEvent.click(input);
    const option = screen.getByRole("option", { name: "improve documentation" });
    expect(option).toHaveClass("custom-option", "selected", "active");
    expect(option).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", option.id);
    expect(input).not.toHaveClass("custom-option");
    expect(screen.getByRole("option", { name: "friction scan" })).not.toHaveClass("custom-option");

    fireEvent.change(input, { target: { value: "documentation" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    expect(screen.getByRole("option")).toHaveClass("custom-option", "active", "selected");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange).toHaveBeenCalledWith(OPTIONS[1]);
    expect(input).not.toHaveClass("custom-option");
  });

  it("keeps disabled and empty pickers closed", () => {
    renderField({ items: [], selectedKey: "", disabled: true, emptyText: "No choices." });
    const input = screen.getByRole("combobox", { name: "Task type" });

    expect(input).toBeDisabled();
    expect(input).toHaveValue("None");
    fireEvent.click(input);
    expect(screen.queryByRole("listbox", { name: "Task type options" })).toBeNull();
  });
});
