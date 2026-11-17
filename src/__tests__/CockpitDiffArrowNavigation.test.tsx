import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { TaskCockpitDiffTab } from "../features/cockpit/ui/TaskCockpitDiffTab";
import type { CockpitDiffSelection, CockpitSessionFile } from "../shared/cockpitFacts";
import { makeEditRecord } from "./factories/index";

function file(path: string): CockpitSessionFile {
  const edits = [makeEditRecord(1000, `before ${path}`, `after ${path}`)];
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
    <>
      <button>Outside list</button>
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
    </>
  );
}

describe("Cockpit Diff file list arrow navigation (connected)", () => {
  it("changes the previewed file with ArrowDown/ArrowUp and keeps category controls inert", () => {
    render(<Harness files={[file("/ws/a/one.ts"), file("/ws/b/one.ts"), file("/ws/c.ts")]} />);
    const rows = screen.getAllByTitle(/\.ts$/);
    screen.getByRole("button", { name: "Outside list" }).focus();
    // fireEvent models WebKit's pointer activation without native button focus.
    // Never pre-focus the row or send a key to a hardcoded navigation target.
    fireEvent.click(rows[0].querySelector("span")!);
    expect(document.activeElement).toBe(rows[0]);
    const preview = () => screen.getByTestId("cockpit-read-only-diff-viewer").textContent;
    expect(preview()).toContain("after /ws/a/one.ts");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
    expect(preview()).toContain("after /ws/b/one.ts");
    expect(preview()).not.toContain("after /ws/a/one.ts");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown", repeat: true });
    expect(document.activeElement).toBe(rows[2]);
    expect(preview()).toContain("after /ws/c.ts");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(preview()).toContain("after /ws/c.ts");
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(preview()).toContain("after /ws/b/one.ts");
    const viewer = screen.getByTestId("cockpit-read-only-diff-viewer");
    expect(fireEvent.keyDown(viewer, { key: "ArrowDown" })).toBe(true);
    expect(preview()).toContain("after /ws/b/one.ts");
    const filter = screen.getByRole("button", { name: "Scratch" });
    filter.focus();
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    expect(document.activeElement).toBe(filter);
    expect(preview()).toContain("after /ws/b/one.ts");
  });
});
