import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReadOnlyDiffViewer } from "../shared/ui/ReadOnlyDiffViewer";
import { TaskCockpitGitDiffPreviewPane } from "../features/cockpit/ui/TaskCockpitGitDiffPreviewPane";
import { buildDiffRows } from "../shared/rendering/diffRows";

vi.mock("../shared/rendering/diffRows", async (original) => {
  const actual = await original<typeof import("../shared/rendering/diffRows")>();
  return { ...actual, buildDiffRows: vi.fn(actual.buildDiffRows) };
});
beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("real viewer calculated reuse", () => {
  it("skips actual row work across file and panel remount, preserving current title/provenance", () => {
    const a = {
      selectedFile: { path: "/repo/a.ts", repoRelativePath: "a.ts", status: "M" },
      originalContent: "export const reuseA = 1;",
      modifiedContent: "export const reuseA = 2;",
      isLoadingDiff: false,
      diffNotice: null,
      comparisonIdentity: "root/a/branch",
      provenance: "Observation A",
    };
    const first = render(<TaskCockpitGitDiffPreviewPane {...a} />);
    const html = screen.getByTestId("cockpit-git-read-only-diff-viewer").innerHTML;
    first.rerender(
      <TaskCockpitGitDiffPreviewPane {...a} provenance="Last accepted A" reviewStatus="Checking" />,
    );
    expect(buildDiffRows).toHaveBeenCalledTimes(1);
    first.rerender(
      <TaskCockpitGitDiffPreviewPane
        {...a}
        selectedFile={{ path: "/repo/b.ts", repoRelativePath: "b.ts", status: "M" }}
        comparisonIdentity="root/b/staged"
        originalContent="export const reuseB = 3;"
        modifiedContent="export const reuseB = 4;"
      />,
    );
    expect(buildDiffRows).toHaveBeenCalledTimes(2);
    first.unmount();
    render(
      <TaskCockpitGitDiffPreviewPane
        {...a}
        reviewStatus="Current"
        provenance="Observation A, freshly validated"
      />,
    );
    expect(buildDiffRows).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("cockpit-git-read-only-diff-viewer").innerHTML).toBe(html);
    expect(screen.getAllByTestId("cockpit-git-read-only-diff-viewer")).toHaveLength(1);
    expect(screen.getByText("a.ts")).toBeTruthy();
    expect(screen.getByText("Observation A, freshly validated")).toBeTruthy();
    expect(screen.queryByText("b.ts")).toBeNull();
  });

  it("does not cache rendering options, callbacks, safety decisions or changed bytes", () => {
    const input = { original: "const reuseOptions = 5;", modified: "const reuseOptions = 6;" };
    const oldClick = vi.fn();
    const currentClick = vi.fn();
    const view = render(<ReadOnlyDiffViewer {...input} onModifiedLineNumberClick={oldClick} />);
    view.rerender(
      <ReadOnlyDiffViewer
        {...input}
        splitView={false}
        enableSyntaxHighlight
        syntaxHighlightLanguage="typescript"
        onModifiedLineNumberClick={currentClick}
      />,
    );
    expect(buildDiffRows).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("read-only-diff-viewer").className).toContain("--unified");
    expect(
      screen.getByTestId("read-only-diff-viewer").querySelector(".syntax-token-keyword"),
    ).toBeTruthy();
    fireEvent.click(screen.getAllByText("1")[1]);
    expect(currentClick).toHaveBeenCalledWith(1, expect.anything());
    expect(oldClick).not.toHaveBeenCalled();
    view.rerender(<ReadOnlyDiffViewer {...input} maxRenderableChars={1} />);
    expect(screen.getByText("Diff too large for inline preview")).toBeTruthy();
    expect(buildDiffRows).toHaveBeenCalledTimes(1);
    view.rerender(<ReadOnlyDiffViewer {...input} modified="const reuseOptions = 7;" />);
    expect(buildDiffRows).toHaveBeenCalledTimes(2);
    expect(screen.getByText("7")).toBeTruthy();
    view.rerender(<ReadOnlyDiffViewer {...input} />);
    expect(buildDiffRows).toHaveBeenCalledTimes(2);
    expect(screen.getByText("6")).toBeTruthy();
  });
});
