import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { FileSearchResults } from "../features/workspace/ui/FileSearchResults";
import type { FileSearchResult } from "../types";

function makeResult(overrides: Partial<FileSearchResult> = {}): FileSearchResult {
  return {
    name: "test.ts",
    path: "/ws/src/test.ts",
    relativePath: "src/test.ts",
    ...overrides,
  };
}

describe("FileSearchResults", () => {
  it.each([
    [true, "Searching files"],
    [false, "No files found"],
  ] as const)("FileSearchResults wording: searching=%s announces %s", (isSearching, label) => {
    render(
      <FileSearchResults
        query=" helper "
        results={[]}
        isSearching={isSearching}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getByText(label)).toBeVisible();
    expect(screen.getByText(/"helper"/)).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("renders search results", () => {
    const results = [
      makeResult({
        name: "myhelper.ts",
        relativePath: "src/myhelper.ts",
        path: "/ws/src/myhelper.ts",
      }),
      makeResult({
        name: "helperutils.ts",
        relativePath: "src/helperutils.ts",
        path: "/ws/src/helperutils.ts",
      }),
    ];
    render(
      <FileSearchResults
        query="helper"
        results={results}
        isSearching={false}
        onOpenFile={vi.fn()}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(screen.getByRole("button", { name: /src\/myhelper\.ts/ })).toHaveTextContent(
      "myhelper.ts",
    );
    expect(screen.getByRole("button", { name: /helperutils\.ts/ })).toBeVisible();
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

  it("renders every result in a long list", () => {
    const results = Array.from({ length: 50 }, (_, i) =>
      makeResult({
        name: `file-${i}.ts`,
        path: `/ws/src/file-${i}.ts`,
        relativePath: `src/file-${i}.ts`,
      }),
    );
    render(
      <FileSearchResults query="file" results={results} isSearching={false} onOpenFile={vi.fn()} />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(50);
  });
});
