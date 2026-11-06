import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { TaskCockpitDiffTab } from "../features/cockpit/ui/TaskCockpitDiffTab";
import type { CockpitSessionFile, EditRecord } from "../shared/cockpitFacts";
import { makeEditRecord } from "./factories/index";

const { mockCockpitDiffPane } = vi.hoisted(() => ({
  mockCockpitDiffPane: vi.fn(() => <div data-testid="diff-pane" />),
}));
vi.mock("../features/cockpit/ui/CockpitDiffPane", () => ({ CockpitDiffPane: mockCockpitDiffPane }));
vi.mock("../features/cockpit/ui/CockpitSessionFileList", () => ({
  CockpitSessionFileList: vi.fn(() => <div data-testid="session-file-list" />),
}));

function makeSessionFile(path: string, editCount: number): CockpitSessionFile {
  const edits: EditRecord[] = Array.from({ length: editCount }, (_, index) =>
    makeEditRecord(1000 + index, index === 0 ? "old" : `new ${index - 1}`, `new ${index}`),
  );
  return {
    path,
    firstEditTs: edits[0]?.ts ?? 0,
    lastEditTs: edits[edits.length - 1]?.ts ?? 0,
    edits,
    editCount: edits.length,
    hasWrite: false,
    hasNewFile: false,
    hasDelete: false,
    hunkCount: 0,
  };
}
function renderDiffTab(overrides: Partial<Parameters<typeof TaskCockpitDiffTab>[0]> = {}) {
  const props: Parameters<typeof TaskCockpitDiffTab>[0] = {
    files: [makeSessionFile("/ws/tmp/E0005/T1634/source-worktree/src/App.tsx", 2)],
    selected: null,
    filters: { worktree: true, scratch: false, taskHarness: false },
    rootStatus: "ready",
    workspaceRoot: "/ws",
    onCategoryToggle: vi.fn(),
    onSelect: vi.fn(),
    onRevealFile: vi.fn(),
    onOpenAgentDiffTab: vi.fn(),
    ...overrides,
  };
  return { ...render(<TaskCockpitDiffTab {...props} />), props };
}

describe("TaskCockpitDiffTab", () => {
  beforeEach(() => vi.clearAllMocks());
  it("renders one captured summary and three accessible independent category controls", () => {
    renderDiffTab();
    expect(screen.getByText("2 captured edits across 1 file")).toBeTruthy();
    const cluster = screen.getByRole("group", { name: "Diff categories" });
    expect(within(cluster).getAllByRole("button")).toHaveLength(3);
    for (const [label, pressed] of [
      ["Worktree", "true"],
      ["Scratch", "false"],
      ["Task", "false"],
    ]) {
      expect(
        within(cluster).getByRole("button", { name: label }).getAttribute("aria-pressed"),
      ).toBe(pressed);
    }
    expect(within(cluster).queryByRole("button", { name: "Task harness" })).toBeNull();
    expect(within(cluster).queryByText("Task harness")).toBeNull();
    expect(within(cluster).getByRole("button", { name: "Task" })).toHaveAttribute(
      "title",
      "Captured workspace task and harness edits",
    );
    expect(screen.queryByText(/Pinned|Following latest|Include harness/)).toBeNull();
  });
  it("toggles only the requested category through semantic buttons", () => {
    const { props } = renderDiffTab();
    fireEvent.click(screen.getByRole("button", { name: "Scratch" }));
    fireEvent.click(screen.getByRole("button", { name: "Worktree" }));
    fireEvent.click(screen.getByRole("button", { name: "Task" }));
    expect(props.onCategoryToggle).toHaveBeenNthCalledWith(1, "scratch");
    expect(props.onCategoryToggle).toHaveBeenNthCalledWith(2, "worktree");
    expect(props.onCategoryToggle).toHaveBeenNthCalledWith(3, "taskHarness");
  });
  it("projects the enabled Task category without changing adjacent pressed states", () => {
    renderDiffTab({ filters: { worktree: true, scratch: false, taskHarness: true } });
    const cluster = screen.getByRole("group", { name: "Diff categories" });
    expect(within(cluster).getByRole("button", { name: "Task" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(cluster).getByRole("button", { name: "Worktree" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(cluster).getByRole("button", { name: "Scratch" })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });
  it("honestly renders no matches and all-off without a spinner or hidden-file pane", () => {
    const { rerender, props } = renderDiffTab({ files: [], selected: { path: "/hidden.ts" } });
    expect(screen.getByText("No captured edits in enabled categories.")).toBeTruthy();
    expect(screen.getByText("0 captured edits across 0 files")).toBeTruthy();
    expect(mockCockpitDiffPane).toHaveBeenLastCalledWith(
      expect.objectContaining({ selection: null, files: [] }),
      undefined,
    );
    rerender(
      <TaskCockpitDiffTab
        {...props}
        filters={{ worktree: false, scratch: false, taskHarness: false }}
      />,
    );
    expect(screen.getByText("Select a category to show captured edits.")).toBeTruthy();
  });
  it("exposes unavailable root context without guessing or hiding enabled aliases", () => {
    renderDiffTab({ rootStatus: "unavailable" });
    expect(screen.getByRole("status").textContent).toBe(
      "Worktree root unavailable; source aliases still shown.",
    );
    expect(screen.getByTestId("session-file-list")).toBeTruthy();
  });
});
