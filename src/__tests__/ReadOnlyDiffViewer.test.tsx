import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReadOnlyDiffViewer } from "../shared/ui/ReadOnlyDiffViewer";

describe("ReadOnlyDiffViewer", () => {
  it("renders a static side-by-side diff for non-empty changes", () => {
    render(<ReadOnlyDiffViewer original={"same\nold"} modified={"same\nnew"} splitView />);

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.className).toContain("read-only-diff-viewer--split");
    expect(screen.getByText("old")).toBeDefined();
    expect(screen.getByText("new")).toBeDefined();
    expect(viewer.querySelectorAll(".read-only-diff-side-scroll")).toHaveLength(2);
    expect(viewer.querySelector(".read-only-diff-static--old")).toBeDefined();
    expect(viewer.querySelector(".read-only-diff-static--new")).toBeDefined();
  });

  it("renders a unified static diff when splitView is false", () => {
    render(<ReadOnlyDiffViewer original={"same\nold"} modified={"same\nnew"} splitView={false} />);

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.className).toContain("read-only-diff-viewer--unified");
    expect(viewer.querySelector(".read-only-diff-static--unified")).toBeDefined();
    expect(screen.getByText("old")).toBeDefined();
    expect(screen.getByText("new")).toBeDefined();
  });

  it.each(["read-only-diff-viewer--git-wrap", "read-only-diff-viewer--wrap"])(
    "preserves whitespace, Unicode and logical rows in %s unified and empty-side diffs",
    (wrapClass) => {
      const oldLine = "const path = 'α/" + "long-token".repeat(20) + "';  \t";
      const newLine = oldLine.replace("α/", "β/");
      const { rerender } = render(
        <ReadOnlyDiffViewer
          original={oldLine}
          modified={newLine}
          splitView={false}
          className={wrapClass}
          enableSyntaxHighlight
          syntaxHighlightLanguage="typescript"
        />,
      );
      const viewer = screen.getByTestId("read-only-diff-viewer");
      const rows = viewer.querySelectorAll("tr");
      expect(rows).toHaveLength(2);
      expect(rows[0].querySelector("pre")?.textContent).toBe(oldLine);
      expect(rows[1].querySelector("pre")?.textContent).toBe(newLine);
      expect(rows[0].querySelector(".read-only-diff-marker")?.textContent).toBe("−");
      expect(rows[1].querySelector(".read-only-diff-marker")?.textContent).toBe("+");
      expect(viewer.querySelector(".read-only-diff-inline")).not.toBeNull();
      expect(viewer.querySelector(".syntax-token-keyword")).not.toBeNull();
      rerender(
        <ReadOnlyDiffViewer
          original=""
          modified={newLine + "\n\nend"}
          splitView={false}
          className={wrapClass}
        />,
      );
      expect(Array.from(viewer.querySelectorAll("pre"), (pre) => pre.textContent)).toEqual([
        newLine,
        "",
        "end",
      ]);
      rerender(
        <ReadOnlyDiffViewer
          original={oldLine}
          modified=""
          splitView={false}
          className={wrapClass}
        />,
      );
      expect(viewer.querySelector("pre")?.textContent).toBe(oldLine);
      expect(viewer.querySelector(".read-only-diff-marker")?.textContent).toBe("−");
    },
  );

  it("renders inline character highlights for changed lines", () => {
    render(<ReadOnlyDiffViewer original={"const value = 8;"} modified={"const value = 9;"} />);

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.querySelector(".read-only-diff-inline.old")?.textContent).toBe("8");
    expect(viewer.querySelector(".read-only-diff-inline.new")?.textContent).toBe("9");
  });

  it("renders syntax tokens only when explicitly enabled", () => {
    render(
      <ReadOnlyDiffViewer
        original={"const value = 8;"}
        modified={"const value = 9;"}
        splitView={false}
        enableSyntaxHighlight
        syntaxHighlightLanguage="typescript"
      />,
    );

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.className).toContain("read-only-diff-viewer--syntax-highlighted");
    expect(viewer.querySelector(".syntax-token-keyword")?.textContent).toBe("const");
    expect(
      viewer.querySelector(".read-only-diff-inline.new .syntax-token-number")?.textContent,
    ).toBe("9");
  });

  it("keeps non-cockpit callers plaintext by default", () => {
    render(
      <ReadOnlyDiffViewer
        original={"const value = 8;"}
        modified={"const value = 9;"}
        splitView={false}
        syntaxHighlightLanguage="typescript"
      />,
    );

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.className).not.toContain("read-only-diff-viewer--syntax-highlighted");
    expect(viewer.querySelector(".syntax-token-keyword")).toBeNull();
    expect(viewer.querySelector(".read-only-diff-inline.new")?.textContent).toBe("9");
  });

  it("falls back to plaintext for unsupported languages", () => {
    render(
      <ReadOnlyDiffViewer
        original={"alpha"}
        modified={"beta"}
        splitView={false}
        enableSyntaxHighlight
        syntaxHighlightLanguage="plaintext"
      />,
    );

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.className).not.toContain("read-only-diff-viewer--syntax-highlighted");
    expect(viewer.querySelector(".syntax-token-keyword")).toBeNull();
    expect(screen.getByText("beta")).toBeDefined();
  });

  it("uses a static empty-side fallback so deletions render as removed lines", () => {
    render(<ReadOnlyDiffViewer original={"removed\ncontent"} modified="" splitView />);

    expect(screen.getByTestId("read-only-diff-empty-side")).toBeDefined();
    expect(screen.getByText("removed")).toBeDefined();
    expect(screen.getByText("content")).toBeDefined();
    expect(screen.getAllByText("−")).toHaveLength(2);
  });

  it("uses the static empty-side fallback for additions and routes modified line clicks", () => {
    const onModifiedLineNumberClick = vi.fn();
    render(
      <ReadOnlyDiffViewer
        original=""
        modified={"added\ncontent"}
        splitView
        onModifiedLineNumberClick={onModifiedLineNumberClick}
      />,
    );

    expect(screen.getByTestId("read-only-diff-empty-side")).toBeDefined();
    expect(screen.getByText("added")).toBeDefined();
    expect(screen.getByText("content")).toBeDefined();
    fireEvent.click(screen.getByText("1"));
    expect(onModifiedLineNumberClick).toHaveBeenCalledWith(1, expect.anything());
  });

  it("shows a safety message instead of rendering very large diffs", () => {
    render(
      <ReadOnlyDiffViewer
        original={"a\nb\nc"}
        modified={"d\ne\nf"}
        maxRenderableLines={2}
        maxRenderableChars={1_000}
      />,
    );

    expect(screen.getByText("Diff too large for inline preview")).toBeDefined();
    expect(screen.queryByTestId("read-only-diff-empty-side")).toBeNull();
    expect(screen.queryByText("a")).toBeNull();
  });

  it("fails closed before row-building for the documented default large-line limit", () => {
    const original = Array.from({ length: 10_001 }, (_, idx) => `old ${idx}`).join("\n");
    const modified = Array.from({ length: 10_001 }, (_, idx) => `new ${idx}`).join("\n");

    render(<ReadOnlyDiffViewer original={original} modified={modified} />);

    expect(screen.getByText("Diff too large for inline preview")).toBeDefined();
    expect(screen.queryByText("old 0")).toBeNull();
  });

  it("routes modified line-number clicks in normal split diffs", () => {
    const onModifiedLineNumberClick = vi.fn();
    render(
      <ReadOnlyDiffViewer
        original={"line 1\nold"}
        modified={"line 1\nnew"}
        onModifiedLineNumberClick={onModifiedLineNumberClick}
      />,
    );

    fireEvent.click(screen.getAllByText("2")[1]);

    expect(onModifiedLineNumberClick).toHaveBeenCalledTimes(1);
    expect(onModifiedLineNumberClick.mock.calls[0][0]).toBe(2);
  });

  it("uses Pi tool hunk line numbers instead of re-numbering snippets from line 1", () => {
    const onModifiedLineNumberClick = vi.fn();
    render(
      <ReadOnlyDiffViewer
        original={"old value"}
        modified={"new value"}
        splitView={false}
        className="read-only-diff-viewer--wrap pi-tool-diff-cockpit"
        hunkDiffPayload={{
          before: "old value",
          after: "new value",
          source: "pi-rpc-tool-result-diff",
          toolName: "edit",
          hunks: [
            {
              path: "/ws/src/file.ts",
              beforeStartLine: 41,
              beforeEndLine: 41,
              afterStartLine: 42,
              afterEndLine: 42,
              oldText: "old value",
              newText: "new value",
            },
          ],
        }}
        onModifiedLineNumberClick={onModifiedLineNumberClick}
      />,
    );

    const viewer = screen.getByTestId("read-only-diff-viewer");
    expect(viewer.className).toContain("read-only-diff-viewer--wrap");
    expect(Array.from(viewer.querySelectorAll("pre"), (pre) => pre.textContent)).toEqual([
      "@@ -41 +42 @@",
      "old value",
      "new value",
    ]);
    fireEvent.click(screen.getByText("42"));

    expect(screen.queryByText("1")).toBeNull();
    expect(onModifiedLineNumberClick).toHaveBeenCalledWith(42, expect.anything());
  });
});
