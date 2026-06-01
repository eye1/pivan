import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import type { CockpitDiffSelection, CockpitTurn, EditRecord } from "../types";
import { makeCockpitTurn, makeTurnFile } from "./factories";

// ---------------------------------------------------------------------------
// CockpitDiffPane component rendering
// ---------------------------------------------------------------------------

const { mockReadOnlyDiffViewer } = vi.hoisted(() => ({
  mockReadOnlyDiffViewer: vi.fn(
    (props: {
      original: string;
      modified: string;
      splitView?: boolean;
      testId?: string;
      hunkDiffPayload?: unknown;
      onModifiedLineNumberClick?: unknown;
    }) => (
      <div
        data-testid={props.testId ?? "mock-read-only-diff-viewer"}
        data-original={props.original}
        data-modified={props.modified}
        data-split-view={String(props.splitView)}
        data-has-line-click={String(Boolean(props.onModifiedLineNumberClick))}
        data-has-hunk-payload={String(Boolean(props.hunkDiffPayload))}
      />
    ),
  ),
}));

vi.mock("../components/ReadOnlyDiffViewer", () => ({
  ReadOnlyDiffViewer: mockReadOnlyDiffViewer,
}));

const { mockSetSelectedEditIdx, mockSetWindowStart } = vi.hoisted(() => ({
  mockSetSelectedEditIdx: vi.fn(),
  mockSetWindowStart: vi.fn(),
}));

vi.mock("../hooks/useEditWindow", () => ({
  useEditWindow: (
    edits: EditRecord[],
    _externalSelectedIdx?: number | "total",
    _externalWindowStart?: number,
    options: { allowTotal?: boolean } = {},
  ) => ({
    visibleEdits: edits.slice(0, 5),
    olderCount: 0,
    newerCount: Math.max(0, edits.length - 5),
    original: "original content",
    modified: "modified content",
    selectedEditIdx:
      options.allowTotal === false ? Math.max(0, edits.length - 1) : edits.length > 1 ? "total" : 0,
    setSelectedEditIdx: mockSetSelectedEditIdx,
    windowStart: 0,
    setWindowStart: mockSetWindowStart,
  }),
}));

vi.mock("../parsers", () => ({
  inferLanguage: vi.fn(() => "typescript"),
}));

vi.mock("../utils", () => ({
  formatTurnClock: vi.fn(() => "12:00 AM"),
  relativeTime: vi.fn(() => "1m ago"),
  workspaceRelativePath: vi.fn(() => "repohub-gui/src/App.tsx"),
}));

function makeTurnWithEdits(editCount: number, source?: EditRecord["source"]): CockpitTurn {
  const file = makeTurnFile("/ws/repohub-gui/src/App.tsx", editCount);
  if (source) {
    file.edits = file.edits.map((edit) => ({ ...edit, source }));
  }
  return makeCockpitTurn({
    turnId: "turn-1",
    startedTs: 1000,
    files: {
      "/ws/repohub-gui/src/App.tsx": file,
    },
  });
}

describe("CockpitDiffPane component", () => {
  const noop = () => {};
  const defaultProps = {
    onAddComment: noop,
    onUpdateComment: noop,
    onDeleteComment: noop,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows 'Pick a file' empty state when selection is null", () => {
    render(<CockpitDiffPane {...defaultProps} selection={null} turns={[]} />);
    expect(screen.getByText("Pick a file")).toBeDefined();
    expect(screen.getByText(/Select a file from a turn/)).toBeDefined();
  });

  it("shows 'Pick a file' empty state when selection turn not found in turns", () => {
    const selection: CockpitDiffSelection = { turnId: "nonexistent", path: "/src/App.tsx" };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[]} />);
    expect(screen.getByText("Pick a file")).toBeDefined();
  });

  it("shows 'No inline diff' state when selected file has zero edits", () => {
    const turn = makeTurnWithEdits(0);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[turn]} />);
    expect(screen.getByText("No inline diff")).toBeDefined();
  });

  it("renders edit tabs when edits exist", () => {
    const turn = makeTurnWithEdits(3);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[turn]} />);
    const diff = screen.getByTestId("cockpit-read-only-diff-viewer");
    expect(diff).toBeDefined();
    expect(diff.getAttribute("data-original")).toBe("original content");
    expect(diff.getAttribute("data-modified")).toBe("modified content");
    expect(diff.getAttribute("data-split-view")).toBe("false");
    expect(diff.getAttribute("data-has-line-click")).toBe("true");
    // Should show the total button for multi-edit files
    expect(screen.getByText("∑ total")).toBeDefined();
  });

  it("hides total button and passes hunk line data for hunk-sourced Pi tool-result diffs", () => {
    const turn = makeTurnWithEdits(3, "pi-rpc-tool-result-diff");
    turn.files["/ws/repohub-gui/src/App.tsx"]!.edits = turn.files[
      "/ws/repohub-gui/src/App.tsx"
    ]!.edits.map((edit) => ({
      ...edit,
      toolName: "edit",
      hunks: [
        {
          path: "/ws/repohub-gui/src/App.tsx",
          beforeStartLine: 12,
          beforeEndLine: 12,
          afterStartLine: 12,
          afterEndLine: 12,
          oldText: "old",
          newText: "new",
        },
      ],
    }));
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[turn]} />);
    expect(screen.queryByText("∑ total")).toBeNull();
    expect(screen.getByTestId("pi-tool-diff-cockpit")).toBeDefined();
    expect(screen.getByTestId("pi-tool-diff-cockpit").getAttribute("data-has-hunk-payload")).toBe(
      "true",
    );
  });

  it("displays cockpit diff paths relative to the workspace root", () => {
    const turn = makeTurnWithEdits(1);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(
      <CockpitDiffPane
        {...defaultProps}
        selection={selection}
        turns={[turn]}
        workspaceRoot="/ws"
      />,
    );

    expect(screen.getByText(/repohub-gui\/src\/App\.tsx/)).toBeDefined();
  });

  it("renders a review affordance in the diff pane header", () => {
    const turn = makeTurnWithEdits(1);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    const onOpenReview = vi.fn();
    render(
      <CockpitDiffPane
        {...defaultProps}
        selection={selection}
        turns={[turn]}
        onOpenReview={onOpenReview}
        reviewCount={2}
      />,
    );

    fireEvent.click(screen.getByText("Review (2)"));
    expect(onOpenReview).toHaveBeenCalledTimes(1);
  });

  it("renders and toggles the follow-latest affordance", () => {
    const turn = makeTurnWithEdits(1);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    const onFollowLatestChange = vi.fn();
    render(
      <CockpitDiffPane
        {...defaultProps}
        selection={selection}
        turns={[turn]}
        followLatest={false}
        onFollowLatestChange={onFollowLatestChange}
      />,
    );

    fireEvent.click(screen.getByText("Pinned"));
    expect(onFollowLatestChange).toHaveBeenCalledWith(true);
  });

  it("shows newer overflow button when more than 5 edits", () => {
    const turn = makeTurnWithEdits(8);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[turn]} />);
    expect(screen.getByText(/newer/)).toBeDefined();
  });

  it("does not show newer overflow when 5 or fewer edits", () => {
    const turn = makeTurnWithEdits(3);
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[turn]} />);
    expect(screen.queryByText(/newer/)).toBeNull();
    expect(screen.queryByText(/older/)).toBeNull();
  });
});
