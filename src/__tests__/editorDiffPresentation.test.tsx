import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GitDiffViewer } from "../features/git/ui/GitDiffViewer";

// Real views/renderers/pagination; no Redux, Kanban, session or native setup.
describe("editor diff presentation contracts", () => {
  it("renders absent/loading/text/image/unavailable Git previews and preserves refresh identity", () => {
    const props = {
      selectedDiffPath: null as string | null,
      originalContent: null as string | null,
      modifiedContent: null as string | null,
      diffNotice: null,
      isLoadingDiff: false,
      isActive: true,
      preview: null,
    };
    const { rerender } = render(<GitDiffViewer {...props} />);
    expect(screen.getByText("Pick a changed file")).toBeInTheDocument();
    rerender(<GitDiffViewer {...props} isLoadingDiff />);
    expect(screen.getByText("Loading diff")).toBeInTheDocument();
    const text = {
      ...props,
      selectedDiffPath: "/ws/file.ts",
      originalContent: "",
      modifiedContent: "const next = 1;",
    };
    rerender(<GitDiffViewer {...text} />);
    const viewer = screen.getByTestId("git-read-only-diff-viewer");
    expect(viewer).toHaveTextContent("const next = 1;");
    expect(viewer).toHaveClass(
      "read-only-diff-viewer--unified",
      "read-only-diff-viewer--syntax-highlighted",
      "read-only-diff-viewer--git-wrap",
    );
    rerender(<GitDiffViewer {...text} isLoadingDiff diffNotice="Refreshing" />);
    expect(screen.getByTestId("git-read-only-diff-viewer")).toBe(viewer);
    expect(screen.getByText("Refreshing")).toBeInTheDocument();
    rerender(
      <GitDiffViewer
        {...text}
        preview={{ kind: "image", source: "working-tree", mime: "image/png", data: "YWJj" }}
      />,
    );
    expect(screen.getByRole("img")).toHaveAttribute("src", "data:image/png;base64,YWJj");
    expect(screen.queryByTestId("git-read-only-diff-viewer")).not.toBeInTheDocument();
    rerender(
      <GitDiffViewer
        {...text}
        preview={{ kind: "fallback", reason: "missing", message: "Image missing" }}
      />,
    );
    expect(screen.getByText("Image missing")).toBeInTheDocument();
    rerender(<GitDiffViewer {...text} isActive={false} />);
    expect(screen.queryByTestId("git-read-only-diff-viewer")).not.toBeInTheDocument();
  });
});
