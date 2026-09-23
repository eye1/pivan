import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { CockpitSessionFileList } from "../features/cockpit/ui/CockpitSessionFileList";
import type { CockpitSessionFile } from "../shared/cockpitFacts";
import { makeEditRecord } from "./factories/index";

vi.mock("../utils", () => ({
  relativeTime: vi.fn(() => "1m ago"),
  workspaceRelativePath: vi.fn((_path: string) => "src/App.tsx"),
}));

function makeSessionFile(overrides: Partial<CockpitSessionFile> = {}): CockpitSessionFile {
  const edits = overrides.edits ?? [makeEditRecord(1000, "old", "new")];
  return {
    path: "/ws/src/App.tsx",
    firstEditTs: edits[0]?.ts ?? 0,
    lastEditTs: edits[edits.length - 1]?.ts ?? 0,
    edits,
    editCount: edits.length,
    hasWrite: false,
    hasNewFile: false,
    hasDelete: false,
    hunkCount: edits.reduce((total, edit) => total + (edit.hunks?.length ?? 0), 0),
    ...overrides,
  };
}

describe("CockpitSessionFileList", () => {
  it("renders empty state when no session files are captured", () => {
    const { container } = render(
      <CockpitSessionFileList
        files={[]}
        selected={null}
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(container.querySelector(".task-cockpit-timeline-list")).toBeNull();
    expect(screen.getByText("No session diffs yet")).toBeDefined();
  });

  it("renders session files in one list card", () => {
    const { container } = render(
      <CockpitSessionFileList
        files={[makeSessionFile({ editCount: 2, edits: [makeEditRecord(), makeEditRecord(1100)] })]}
        selected={null}
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(container.querySelectorAll(".task-cockpit-turn-card")).toHaveLength(1);
    expect(screen.getByText("Session files")).toBeDefined();
    expect(screen.getByText("App.tsx")).toBeDefined();
    expect(container.querySelector(".task-cockpit-turn-meta")?.textContent).toContain("1 file");
    expect(container.querySelector(".task-cockpit-turn-file-meta")?.textContent).toContain(
      "2 edits",
    );
  });

  it("shows write, new file, delete, and hunk badges", () => {
    const file = makeSessionFile({
      hasWrite: true,
      hasNewFile: true,
      hasDelete: true,
      hunkCount: 1,
      edits: [
        {
          ...makeEditRecord(),
          hunks: [
            {
              path: "/ws/src/App.tsx",
              beforeStartLine: 10,
              beforeEndLine: 10,
              afterStartLine: 10,
              afterEndLine: 10,
              oldText: "old",
              newText: "new",
            },
          ],
        },
      ],
    });
    const { container } = render(
      <CockpitSessionFileList
        files={[file]}
        selected={null}
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const meta = container.querySelector(".task-cockpit-turn-file-meta")?.textContent ?? "";
    expect(meta).toContain("write");
    expect(meta).toContain("new file");
    expect(meta).toContain("delete");
    expect(meta).toContain("1 hunk");
  });

  it("calls onSelect with file/session selection when a file is clicked", () => {
    const onSelect = vi.fn();
    const { container } = render(
      <CockpitSessionFileList
        files={[makeSessionFile()]}
        selected={null}
        onSelect={onSelect}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    (container.querySelector(".task-cockpit-turn-file-main") as HTMLElement).click();
    expect(onSelect).toHaveBeenCalledWith({ path: "/ws/src/App.tsx" });
  });

  it("highlights selected file", () => {
    const { container } = render(
      <CockpitSessionFileList
        files={[makeSessionFile(), makeSessionFile({ path: "/ws/src/utils.ts" })]}
        selected={{ path: "/ws/src/App.tsx" }}
        onSelect={vi.fn()}
        onRevealFile={vi.fn()}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    const selected = container.querySelector(".task-cockpit-turn-file.selected");
    expect(selected?.textContent).toContain("App.tsx");
  });

  it("reveals the file without selecting it and retains the open diff button", () => {
    const onRevealFile = vi.fn();
    const onSelect = vi.fn();
    const { container } = render(
      <CockpitSessionFileList
        files={[makeSessionFile()]}
        selected={null}
        onSelect={onSelect}
        onRevealFile={onRevealFile}
        onOpenAgentDiffTab={vi.fn()}
      />,
    );
    expect(container.querySelectorAll('button[title="Reveal file"]').length).toBe(1);
    expect(container.querySelectorAll('button[title="Open diff in a tab"]').length).toBe(1);
    screen.getByTitle("Reveal file").click();
    expect(onRevealFile).toHaveBeenCalledWith("/ws/src/App.tsx");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
