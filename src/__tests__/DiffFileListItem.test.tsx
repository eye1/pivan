import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { DiffFileListItem } from "../components/DiffFileListItem";
import type { GitChangedFile } from "../types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeFile(overrides: Partial<GitChangedFile> = {}): GitChangedFile {
  return {
    path: "/ws/repohub-gui/src/App.tsx",
    repoRelativePath: "src/App.tsx",
    status: "M",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// DiffFileListItem
// ---------------------------------------------------------------------------

describe("DiffFileListItem", () => {
  it("renders filename, directory path, and status", () => {
    const file = makeFile({ repoRelativePath: "src/components/App.tsx" });
    render(<DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />);
    expect(screen.getByText("App.tsx")).toBeDefined();
    expect(screen.getByText("src/components")).toBeDefined();
    expect(screen.getByText("M")).toBeDefined();
  });

  it("renders only filename for root-level files (no dir)", () => {
    const file = makeFile({ repoRelativePath: "README.md" });
    render(<DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />);
    expect(screen.getByText("README.md")).toBeDefined();
    // No directory element rendered
    expect(screen.queryByText("src/components")).toBeNull();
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

  it("renders diff-file-filename, diff-file-dir, and tree-meta classes", () => {
    const file = makeFile({ repoRelativePath: "src/components/App.tsx" });
    const { container } = render(
      <DiffFileListItem file={file} selectedDiffPath={null} onOpenDiff={vi.fn()} />,
    );
    expect(container.querySelector(".diff-file-filename")).toBeDefined();
    expect(container.querySelector(".diff-file-dir")).toBeDefined();
    expect(container.querySelector(".tree-meta")).toBeDefined();
  });
});
