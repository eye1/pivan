import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TaskCockpitDiffTab } from "../features/cockpit/ui/TaskCockpitDiffTab";
import type { CockpitDiffSelection, CockpitSessionFile } from "../shared/cockpitFacts";
import { makeEditRecord } from "./factories/index";

vi.mock("../features/cockpit/ui/CockpitDiffPane", () => ({
  CockpitDiffPane: ({ selection }: { selection: CockpitDiffSelection | null }) => (
    <div data-testid="diff-pane">{selection?.path ?? "none"}</div>
  ),
}));

function file(path: string): CockpitSessionFile {
  const edits = [makeEditRecord(1000, "old", "new")];
  return {
    path,
    firstEditTs: 1000,
    lastEditTs: 1000,
    edits,
    editCount: 1,
    hasWrite: false,
    hasNewFile: false,
    hasDelete: false,
    hunkCount: 0,
  };
}

function Harness({ files }: { files: CockpitSessionFile[] }) {
  const [selected, setSelected] = useState<CockpitDiffSelection | null>(null);
  return (
    <TaskCockpitDiffTab
      files={files}
      selected={selected}
      filters={{ worktree: true, scratch: false, taskHarness: false }}
      rootStatus="ready"
      workspaceRoot="/ws"
      onCategoryToggle={vi.fn()}
      onSelect={setSelected}
      onRevealFile={vi.fn()}
      onOpenAgentDiffTab={vi.fn()}
    />
  );
}

describe("Cockpit Diff file list arrow navigation (connected)", () => {
  it("changes the previewed file with ArrowDown/ArrowUp and keeps category controls inert", () => {
    render(<Harness files={[file("/ws/a/one.ts"), file("/ws/b/one.ts"), file("/ws/c.ts")]} />);
    const rows = screen.getAllByTitle(/\.ts$/);
    rows[0].focus();
    fireEvent.keyDown(rows[0], { key: "ArrowDown" });
    expect(screen.getByTestId("diff-pane").textContent).toBe("/ws/b/one.ts");
    fireEvent.keyDown(rows[1], { key: "ArrowDown" });
    expect(screen.getByTestId("diff-pane").textContent).toBe("/ws/c.ts");
    fireEvent.keyDown(rows[2], { key: "ArrowDown" });
    expect(screen.getByTestId("diff-pane").textContent).toBe("/ws/c.ts");
    fireEvent.keyDown(rows[2], { key: "ArrowUp" });
    expect(screen.getByTestId("diff-pane").textContent).toBe("/ws/b/one.ts");
    fireEvent.keyDown(screen.getByRole("button", { name: "Scratch" }), { key: "ArrowDown" });
    expect(screen.getByTestId("diff-pane").textContent).toBe("/ws/b/one.ts");
  });
});
