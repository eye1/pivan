import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { DiffFileListItem } from "../features/git/ui/DiffFileListItem";
import type { GitChangedFile } from "../shared/git";

function makeFile(overrides: Partial<GitChangedFile> = {}): GitChangedFile {
  return {
    path: "/ws/repohub-gui/src/App.tsx",
    repoRelativePath: "src/App.tsx",
    status: "M",
    ...overrides,
  };
}

describe("DiffFileListItem", () => {
  it("renders filename, directory path, and status", () => {
    const file = makeFile({ repoRelativePath: "src/components/App.tsx" });
    render(<DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />);
    expect(screen.getByText("App.tsx")).toHaveClass("diff-file-filename");
    expect(screen.getByText("src/components")).toHaveClass("diff-file-dir");
    expect(screen.getByText("M")).toHaveClass("tree-meta");
  });

  it("renders only filename for root-level files (no dir)", () => {
    const file = makeFile({ repoRelativePath: "README.md" });
    render(<DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />);
    expect(screen.getByText("README.md")).toBeDefined();
    expect(screen.getByRole("button").querySelector(".diff-file-dir")).toBeNull();
  });

  it("applies active class when selected", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem file={file} selectedDiffPath={file.path} onOpenDiff={vi.fn()} />,
    );
    const btn = container.querySelector("button");
    expect(btn?.className).toContain("active");
  });

  it("does not apply active class when not selected", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem file={file} selectedDiffPath={"/ws/other/file.ts"} onOpenDiff={vi.fn()} />,
    );
    const btn = container.querySelector("button");
    expect(btn?.className).not.toContain("active");
  });

  it("calls onOpenDiff with the file on click", () => {
    const file = makeFile({ repoRelativePath: "src/unique-click-test.tsx" });
    const onOpenDiff = vi.fn();
    render(<DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={onOpenDiff} />);
    const btn = screen.getByText("unique-click-test.tsx");
    btn.click();
    expect(onOpenDiff).toHaveBeenCalledWith(file);
  });

  it("renders in an <li> wrapper", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />,
    );
    expect(container.querySelector("li")).toBeDefined();
  });

  it("calls onRevealFile with the file on reveal icon click", () => {
    const file = makeFile({ repoRelativePath: "src/reveal-test.ts" });
    const onRevealFile = vi.fn();
    render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={null}
        onOpenDiff={vi.fn()}
        onRevealFile={onRevealFile}
      />,
    );
    const revealIcon = screen.getByLabelText(`Reveal ${file.repoRelativePath} in file tree`);
    fireEvent.click(revealIcon);
    expect(onRevealFile).toHaveBeenCalledWith(file);
  });

  it.each([["Reveal src/App.tsx in file tree", "Reveal in file tree"]])(
    "DiffFileListItem wording: %s has tooltip %s",
    (name, tooltip) => {
      const file = makeFile();
      render(
        <DiffFileListItem
          file={file}
          selectedDiffPath={null}
          onOpenDiff={vi.fn()}
          onRevealFile={vi.fn()}
        />,
      );
      expect(screen.getByRole("button", { name })).toHaveAttribute("title", tooltip);
    },
  );

  it("does not render reveal icon when onRevealFile is not provided", () => {
    const file = makeFile();
    render(<DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />);
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
