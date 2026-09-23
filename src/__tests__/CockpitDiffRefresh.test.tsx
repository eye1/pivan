import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { CockpitDiffPane } from "../features/cockpit/ui/CockpitDiffPane";
import type { CockpitSessionFile } from "../shared/cockpitFacts";
import { makeEditRecord } from "./factories/index";

function file(path = "/ws/a.ts", count = 8): CockpitSessionFile {
  const edits = Array.from({ length: count }, (_, i) => ({
    ...makeEditRecord(i + 1, `const value = ${i};`, `const value = ${i + 1};`),
    source: "pi-rpc-tool-result-diff" as const,
  }));
  return {
    path,
    edits,
    firstEditTs: 1,
    lastEditTs: count,
    editCount: count,
    hasWrite: false,
    hasNewFile: false,
    hasDelete: false,
    hunkCount: 0,
  };
}

afterEach(cleanup);

describe("Cockpit real-renderer refresh lifecycle", () => {
  it("resets file identity with equal edit counts and follows genuine newest payload changes", () => {
    const selected = file();
    const { rerender } = render(
      <CockpitDiffPane selection={{ path: selected.path }} files={[selected]} />,
    );
    fireEvent.click(screen.getByText(/older/));
    fireEvent.click(screen.getByText(/^edit 2 /));
    const other = file("/ws/b.ts");
    rerender(<CockpitDiffPane selection={{ path: other.path }} files={[selected, other]} />);
    expect(screen.getByText(/^edit 8 /).className).toContain("active");
    const next = {
      ...other,
      edits: [...other.edits, makeEditRecord(9, "const value = 8;", "const value = 999;")],
    };
    rerender(<CockpitDiffPane selection={{ path: other.path }} files={[next]} />);
    expect(screen.getByText(/^edit 9 /).className).toContain("active");
    expect(screen.getByTestId("cockpit-read-only-diff-viewer").textContent).toContain("999");
  });

  it("updates hunk payload changes even with unchanged before/after strings and edit count", () => {
    const selected = file("/ws/a.ts", 1);
    selected.edits[0].hunks = [
      {
        path: selected.path,
        beforeStartLine: 10,
        beforeEndLine: 10,
        afterStartLine: 10,
        afterEndLine: 10,
        oldText: "old hunk",
        newText: "new hunk",
      },
    ];
    const { rerender } = render(
      <CockpitDiffPane selection={{ path: selected.path }} files={[selected]} />,
    );
    const viewer = screen.getByTestId("pi-tool-diff-cockpit");
    expect(viewer.textContent).toContain("new hunk");
    const next = structuredClone(selected);
    next.edits[0].hunks![0].newText = "updated hunk";
    rerender(<CockpitDiffPane selection={{ path: selected.path }} files={[next]} />);
    expect(screen.getByTestId("pi-tool-diff-cockpit")).toBe(viewer);
    expect(viewer.textContent).toContain("updated hunk");
  });
  it("retains DOM, selection, scroll and edit window on equivalent records and unrelated files", () => {
    const selected = file();
    const { rerender } = render(
      <CockpitDiffPane selection={{ path: selected.path }} files={[selected]} />,
    );
    fireEvent.click(screen.getByText(/older/));
    fireEvent.click(screen.getByText(/^edit 2 /));
    const viewer = screen.getByTestId("pi-tool-diff-cockpit");
    const scroll = viewer.parentElement!;
    const text = viewer.querySelector("pre")!.firstChild!;
    const range = document.createRange();
    range.selectNodeContents(text);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    scroll.scrollTop = 120;
    for (let i = 0; i < 5; i++) {
      rerender(
        <CockpitDiffPane
          selection={{ path: selected.path }}
          files={[file("/ws/other.ts"), structuredClone(selected)]}
        />,
      );
      expect(screen.getByTestId("pi-tool-diff-cockpit")).toBe(viewer);
      expect(viewer.querySelector("pre")!.firstChild).toBe(text);
      expect(window.getSelection()!.anchorNode).toBe(text);
      expect(scroll.scrollTop).toBe(120);
      expect(screen.getByText(/^edit 2 /).className).toContain("active");
    }
  });

  it("does not replace a browsed comparison when a new edit repeats the same payload", () => {
    const selected = file();
    const { rerender } = render(
      <CockpitDiffPane selection={{ path: selected.path }} files={[selected]} />,
    );
    fireEvent.click(screen.getByText(/older/));
    fireEvent.click(screen.getByText(/^edit 2 /));
    const viewer = screen.getByTestId("pi-tool-diff-cockpit");
    const before = viewer.textContent;
    const next = {
      ...selected,
      edits: [...selected.edits, { ...selected.edits[selected.edits.length - 1]!, ts: 9 }],
    };
    rerender(<CockpitDiffPane selection={{ path: selected.path }} files={[next]} />);
    expect(viewer.textContent).toBe(before);
    expect(screen.getByText(/^edit 2 /).className).toContain("active");
    expect(screen.getByText(/newer/)).toBeDefined();
  });
});
