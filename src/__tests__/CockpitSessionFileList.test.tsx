import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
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
  describe("arrow-key file navigation", () => {
    const files = ["/ws/a.ts", "/ws/b.ts", "/ws/c.ts"].map((path) => makeSessionFile({ path }));
    function renderList(onSelect = vi.fn()) {
      const utils = render(
        <CockpitSessionFileList
          files={files}
          selected={null}
          onSelect={onSelect}
          onRevealFile={vi.fn()}
          onOpenAgentDiffTab={vi.fn()}
        />,
      );
      const rows = Array.from(
        utils.container.querySelectorAll<HTMLButtonElement>(".task-cockpit-turn-file-main"),
      );
      return { ...utils, rows, onSelect };
    }

    it("focuses only primary activation, selects once and retains focus across rerenders", () => {
      const { rows, onSelect, rerender, container } = renderList();
      const reveal = screen.getAllByTitle("Reveal file")[0];
      reveal.focus();
      fireEvent.click(rows[0].querySelector(".task-cockpit-turn-file-meta")!);
      expect(document.activeElement).toBe(rows[0]);
      expect(onSelect).toHaveBeenCalledTimes(1);
      rerender(
        <CockpitSessionFileList
          files={files.map((file) => ({ ...file, editCount: 2 }))}
          selected={{ path: files[0].path }}
          onSelect={onSelect}
          onRevealFile={vi.fn()}
          onOpenAgentDiffTab={vi.fn()}
        />,
      );
      expect(document.activeElement).toBe(rows[0]);
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      expect(document.activeElement).toBe(rows[1]);
      expect(onSelect).toHaveBeenLastCalledWith({ path: files[1].path });
      expect(onSelect).toHaveBeenCalledTimes(2);
      // Native Enter/Space produce one click; no additional key selection handler.
      fireEvent.keyDown(document.activeElement!, { key: "Enter" });
      fireEvent.click(document.activeElement!, { detail: 0 });
      expect(onSelect).toHaveBeenCalledTimes(3);
      fireEvent.keyDown(document.activeElement!, { key: " " });
      fireEvent.keyUp(document.activeElement!, { key: " " });
      fireEvent.click(document.activeElement!, { detail: 0 });
      expect(onSelect).toHaveBeenCalledTimes(4);
      const action = container.querySelector<HTMLButtonElement>(
        ".task-cockpit-turn-file-actions button",
      )!;
      action.focus();
      fireEvent.click(action);
      expect(document.activeElement).toBe(action);
      fireEvent.click(rows[0], { button: 2 });
      expect(document.activeElement).toBe(action);
      expect(fireEvent.keyDown(action, { key: "ArrowDown" })).toBe(true);
    });

    it("does not steal outside focus on background refresh or navigate stale removed rows", () => {
      const { rows, onSelect, rerender } = renderList();
      const action = screen.getAllByTitle("Reveal file")[0];
      action.focus();
      const props = {
        selected: null,
        onSelect,
        onRevealFile: vi.fn(),
        onOpenAgentDiffTab: vi.fn(),
      };
      rerender(<CockpitSessionFileList {...props} files={[...files]} />);
      expect(document.activeElement).toBe(action);
      fireEvent.click(rows[0]);
      rerender(<CockpitSessionFileList {...props} files={[files[0], files[2]]} />);
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      expect(onSelect).toHaveBeenLastCalledWith({ path: files[2].path });
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      expect(onSelect).toHaveBeenCalledTimes(2);
      rerender(<CockpitSessionFileList {...props} files={[]} />);
      expect(fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" })).toBe(true);
    });

    it("keeps a single clicked row focused at both endpoints", () => {
      const onSelect = vi.fn();
      render(
        <CockpitSessionFileList
          files={[files[0]]}
          selected={null}
          onSelect={onSelect}
          onRevealFile={vi.fn()}
          onOpenAgentDiffTab={vi.fn()}
        />,
      );
      fireEvent.click(screen.getByTitle("src/App.tsx"));
      const row = document.activeElement;
      fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
      fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
      expect(document.activeElement).toBe(row);
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("selects and focuses the adjacent row, stopping at both boundaries", () => {
      const { rows, onSelect } = renderList();
      const revealDestination = vi.fn();
      rows[1].scrollIntoView = revealDestination;
      rows[0].focus();
      fireEvent.keyDown(rows[0], { key: "ArrowUp" });
      expect(onSelect).not.toHaveBeenCalled();
      fireEvent.keyDown(rows[0], { key: "ArrowDown" });
      expect(onSelect).toHaveBeenLastCalledWith({ path: "/ws/b.ts" });
      expect(document.activeElement).toBe(rows[1]);
      expect(revealDestination).toHaveBeenCalledWith({ block: "nearest" });
      fireEvent.keyDown(rows[1], { key: "ArrowDown" });
      fireEvent.keyDown(rows[2], { key: "ArrowDown" });
      expect(onSelect).toHaveBeenLastCalledWith({ path: "/ws/c.ts" });
      expect(onSelect).toHaveBeenCalledTimes(2);
      fireEvent.keyDown(rows[2], { key: "ArrowUp" });
      expect(onSelect).toHaveBeenLastCalledWith({ path: "/ws/b.ts" });
    });

    it("ignores modified keys, other keys and row action buttons", () => {
      const { rows, onSelect, container } = renderList();
      fireEvent.keyDown(rows[0], { key: "ArrowDown", shiftKey: true });
      fireEvent.keyDown(rows[0], { key: "ArrowDown", metaKey: true });
      fireEvent.keyDown(rows[0], { key: "ArrowDown", ctrlKey: true });
      fireEvent.keyDown(rows[0], { key: "ArrowDown", altKey: true });
      fireEvent.keyDown(rows[0], { key: "ArrowDown", isComposing: true });
      fireEvent.keyDown(rows[0], { key: "Home" });
      const action = container.querySelector<HTMLButtonElement>(
        ".task-cockpit-turn-file-actions button",
      )!;
      const notPrevented = fireEvent.keyDown(action, { key: "ArrowDown" });
      expect(notPrevented).toBe(true);
      expect(onSelect).not.toHaveBeenCalled();
    });
  });
});
