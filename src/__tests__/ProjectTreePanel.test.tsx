import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { FileSearchResults } from "../components/ProjectTreePanel";
import type { FileSearchResult } from "../types";

// ---------------------------------------------------------------------------
// Mocks for FileSearchResults (pure component, no Tauri deps)
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Results factory
// ---------------------------------------------------------------------------

function makeResult(overrides: Partial<FileSearchResult> = {}): FileSearchResult {
  return {
    name: "test.ts",
    path: "/ws/src/test.ts",
    relativePath: "src/test.ts",
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// FileSearchResults
// ---------------------------------------------------------------------------

describe("FileSearchResults", () => {
  it("shows searching state", () => {
    render(
      <FileSearchResults
        query="helper"
        results={[]}
        isSearching={true}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByText("Searching files")).toBeDefined();
    expect(screen.getByText('Looking for "helper"...')).toBeDefined();
  });

  it("shows empty state when no results", () => {
    render(
      <FileSearchResults
        query="nothing"
        results={[]}
        isSearching={false}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByText("No files found")).toBeDefined();
    expect(screen.getByText('No files matched "nothing".')).toBeDefined();
  });

  it("renders search results", () => {
    const results = [
      makeResult({ name: "myhelper.ts", relativePath: "src/myhelper.ts" }),
      makeResult({ name: "helperutils.ts", relativePath: "src/helperutils.ts" }),
    ];
    render(
      <FileSearchResults
        query="helper"
        results={results}
        isSearching={false}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByText("2 results")).toBeDefined();
    expect(screen.getByText("myhelper.ts")).toBeDefined();
    expect(screen.getByText("helperutils.ts")).toBeDefined();
    expect(screen.getByText("src/myhelper.ts")).toBeDefined();
  });

  it("shows singular 'result' for one item", () => {
    const results = [makeResult()];
    render(
      <FileSearchResults
        query="test"
        results={results}
        isSearching={false}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByText("1 result")).toBeDefined();
  });

  it("calls onOpenFile when a result is clicked", () => {
    const onOpenFile = vi.fn();
    const results = [makeResult({ path: "/ws/src/clicked.ts", name: "clicked.ts" })];
    render(
      <FileSearchResults
        query="clicked"
        results={results}
        isSearching={false}
        onOpenFile={onOpenFile}
      />,
    );
    screen.getByText("clicked.ts").click();
    expect(onOpenFile).toHaveBeenCalledWith("/ws/src/clicked.ts");
  });

  it("renders file icons for results", () => {
    const results = [makeResult()];
    const { container } = render(
      <FileSearchResults
        query="test"
        results={results}
        isSearching={false}
        onOpenFile={vi.fn()}
      />,
    );
    expect(container.querySelector(".file-node-icon")?.textContent).toContain("📄");
  });

  it("renders many results without crash", () => {
    const results = Array.from({ length: 50 }, (_, i) =>
      makeResult({ name: `file-${i}.ts`, path: `/ws/src/file-${i}.ts`, relativePath: `src/file-${i}.ts` }),
    );
    const { container } = render(
      <FileSearchResults
        query="file"
        results={results}
        isSearching={false}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByText("50 results")).toBeDefined();
    // All 50 result buttons rendered
    expect(container.querySelectorAll(".file-search-result").length).toBe(50);
  });
});
