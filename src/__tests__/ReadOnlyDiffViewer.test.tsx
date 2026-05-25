import type { MouseEvent } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ReadOnlyDiffViewer } from "../components/ReadOnlyDiffViewer";

const { mockReactDiffViewer } = vi.hoisted(() => ({
  mockReactDiffViewer: vi.fn(
    (props: {
      oldValue: string;
      newValue: string;
      splitView?: boolean;
      showDiffOnly?: boolean;
      hideSummary?: boolean;
      disableWorker?: boolean;
      extraLinesSurroundingDiff?: number;
      onLineNumberClick?: (lineId: string, event: MouseEvent<HTMLTableCellElement>) => void;
    }) => (
      <div
        data-testid="mock-react-diff-viewer"
        data-old={props.oldValue}
        data-new={props.newValue}
        data-split={String(props.splitView)}
        data-show-diff-only={String(props.showDiffOnly)}
        data-hide-summary={String(props.hideSummary)}
        data-disable-worker={String(props.disableWorker)}
        data-extra-lines={String(props.extraLinesSurroundingDiff)}
      >
        <table>
          <tbody>
            <tr>
              <td onClick={(event) => props.onLineNumberClick?.("R7", event)}>7</td>
              <td onClick={(event) => props.onLineNumberClick?.("L2", event)}>2</td>
            </tr>
          </tbody>
        </table>
      </div>
    ),
  ),
}));

vi.mock("react-diff-viewer-continued", () => ({
  default: mockReactDiffViewer,
  DiffMethod: { WORDS_WITH_SPACE: "WORDS_WITH_SPACE" },
}));

describe("ReadOnlyDiffViewer", () => {
  it("renders react-diff-viewer with read-only defaults", () => {
    render(<ReadOnlyDiffViewer original="old" modified="new" splitView={false} />);

    const diff = screen.getByTestId("mock-react-diff-viewer");
    expect(diff.getAttribute("data-old")).toBe("old");
    expect(diff.getAttribute("data-new")).toBe("new");
    expect(diff.getAttribute("data-split")).toBe("false");
    expect(diff.getAttribute("data-show-diff-only")).toBe("true");
    expect(diff.getAttribute("data-hide-summary")).toBe("true");
    expect(diff.getAttribute("data-disable-worker")).toBe("true");
    expect(diff.getAttribute("data-extra-lines")).toBe("3");
  });

  it("uses a static empty-side fallback so deletions render as removed lines", () => {
    render(<ReadOnlyDiffViewer original={"removed\ncontent"} modified="" splitView />);

    expect(screen.queryByTestId("mock-react-diff-viewer")).toBeNull();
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

    expect(screen.queryByTestId("mock-react-diff-viewer")).toBeNull();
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
    expect(screen.queryByTestId("mock-react-diff-viewer")).toBeNull();
  });

  it("routes modified line-number clicks and ignores original line clicks", () => {
    const onModifiedLineNumberClick = vi.fn();
    render(
      <ReadOnlyDiffViewer
        original="old"
        modified="new"
        onModifiedLineNumberClick={onModifiedLineNumberClick}
      />,
    );

    fireEvent.click(screen.getByText("7"));
    fireEvent.click(screen.getByText("2"));

    expect(onModifiedLineNumberClick).toHaveBeenCalledTimes(1);
    expect(onModifiedLineNumberClick.mock.calls[0][0]).toBe(7);
  });
});
