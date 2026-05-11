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
  it("renders file path and status", () => {
    const file = makeFile();
    render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={null}
        onOpenDiff={vi.fn()}
      />,
    );
    expect(screen.getByText("src/App.tsx")).toBeDefined();
    expect(screen.getByText("M")).toBeDefined();
  });

  it("applies active class when selected", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={file.path}
        onOpenDiff={vi.fn()}
      />,
    );
    const btn = container.querySelector("button");
    expect(btn?.className).toContain("active");
  });

  it("does not apply active class when not selected", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={"/ws/other/file.ts"}
        onOpenDiff={vi.fn()}
      />,
    );
    const btn = container.querySelector("button");
    expect(btn?.className).not.toContain("active");
  });

  it("calls onOpenDiff with the file on click", () => {
    const file = makeFile({ repoRelativePath: "src/unique-click-test.tsx" });
    const onOpenDiff = vi.fn();
    render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={null}
        onOpenDiff={onOpenDiff}
      />,
    );
    const btn = screen.getByText("src/unique-click-test.tsx");
    btn.click();
    expect(onOpenDiff).toHaveBeenCalledWith(file);
  });

  it("renders in an <li> wrapper", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={null}
        onOpenDiff={vi.fn()}
      />,
    );
    expect(container.querySelector("li")).toBeDefined();
  });

  it("renders tree-node-label and tree-meta classes", () => {
    const file = makeFile();
    const { container } = render(
      <DiffFileListItem
        file={file}
        selectedDiffPath={null}
        onOpenDiff={vi.fn()}
      />,
    );
    expect(container.querySelector(".tree-node-label")).toBeDefined();
    expect(container.querySelector(".tree-meta")).toBeDefined();
  });
});
