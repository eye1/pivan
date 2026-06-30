import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import type { CockpitDiffSelection, CockpitSessionFile, EditRecord } from "../types";
import { makeEditRecord } from "./factories";

const { mockReadOnlyDiffViewer } = vi.hoisted(() => ({
  mockReadOnlyDiffViewer: vi.fn(
    (props: {
      original: string;
      modified: string;
      splitView?: boolean;
      testId?: string;
      hunkDiffPayload?: unknown;
      onModifiedLineNumberClick?: unknown;
      enableSyntaxHighlight?: boolean;
      syntaxHighlightLanguage?: string;
    }) => (
      <div
        data-testid={props.testId ?? "mock-read-only-diff-viewer"}
        data-original={props.original}
        data-modified={props.modified}
        data-split-view={String(props.splitView)}
        data-has-line-click={String(Boolean(props.onModifiedLineNumberClick))}
        data-has-hunk-payload={String(Boolean(props.hunkDiffPayload))}
        data-enable-syntax-highlight={String(Boolean(props.enableSyntaxHighlight))}
        data-syntax-highlight-language={props.syntaxHighlightLanguage ?? ""}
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

vi.mock("../utils", () => ({
  relativeTime: vi.fn(() => "1m ago"),
  workspaceRelativePath: vi.fn(() => "repohub-gui/src/App.tsx"),
}));

function makeSessionFile(editCount: number, source?: EditRecord["source"]): CockpitSessionFile {
  const edits = Array.from({ length: editCount }, (_, i) =>
    makeEditRecord(1000 + i * 100, i === 0 ? "before 0" : `after ${i - 1}`, `after ${i}`),
  ).map((edit) => (source ? { ...edit, source } : edit));
  return {
    path: "/ws/repohub-gui/src/App.tsx",
    firstEditTs: edits[0]?.ts ?? 0,
    lastEditTs: edits[edits.length - 1]?.ts ?? 0,
    edits,
    editCount: edits.length,
    hasWrite: false,
    hasNewFile: false,
    hasDelete: false,
    hunkCount: edits.reduce((total, edit) => total + (edit.hunks?.length ?? 0), 0),
  };
}

const selection: CockpitDiffSelection = { path: "/ws/repohub-gui/src/App.tsx" };

describe("CockpitDiffPane component", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows 'Pick a file' empty state when selection is null", () => {
    render(<CockpitDiffPane selection={null} files={[]} />);
    expect(screen.getByText("Pick a file")).toBeDefined();
    expect(screen.getByText(/Select a session file/)).toBeDefined();
  });

  it("shows 'Pick a file' empty state when selection path is not in session files", () => {
    render(<CockpitDiffPane selection={{ path: "/src/App.tsx" }} files={[]} />);
    expect(screen.getByText("Pick a file")).toBeDefined();
  });

  it("shows 'No inline diff' state when selected file has zero edits", () => {
    const file = makeSessionFile(0);
    render(<CockpitDiffPane selection={selection} files={[file]} />);
    expect(screen.getByText("No inline diff")).toBeDefined();
  });

  it("renders edit tabs and safe All edits when full-file edits form a continuous chain", () => {
    render(<CockpitDiffPane selection={selection} files={[makeSessionFile(3)]} />);
    const diff = screen.getByTestId("cockpit-read-only-diff-viewer");
    expect(diff).toBeDefined();
    expect(diff.getAttribute("data-original")).toBe("original content");
    expect(diff.getAttribute("data-modified")).toBe("modified content");
    expect(diff.getAttribute("data-split-view")).toBe("false");
    expect(diff.getAttribute("data-has-line-click")).toBe("false");
    expect(diff.getAttribute("data-enable-syntax-highlight")).toBe("true");
    expect(diff.getAttribute("data-syntax-highlight-language")).toBe("typescript");
    expect(screen.queryByText(/Click line numbers to add review comments/)).toBeNull();
    expect(screen.getByText("All edits")).toBeDefined();
  });

  it("hides All edits and passes hunk line data for hunk-sourced Pi tool-result diffs", () => {
    const file = makeSessionFile(3, "pi-rpc-tool-result-diff");
    file.edits = file.edits.map((edit) => ({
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
    file.hunkCount = 3;
    render(<CockpitDiffPane selection={selection} files={[file]} />);
    expect(screen.queryByText("All edits")).toBeNull();
    expect(screen.getByTestId("pi-tool-diff-cockpit")).toBeDefined();
    expect(screen.getByTestId("pi-tool-diff-cockpit").getAttribute("data-has-hunk-payload")).toBe(
      "true",
    );
  });

  it("hides All edits when before/after chain continuity is broken", () => {
    const file = makeSessionFile(2);
    file.edits[1] = { ...file.edits[1]!, before: "not previous after" };
    render(<CockpitDiffPane selection={selection} files={[file]} />);
    expect(screen.queryByText("All edits")).toBeNull();
  });

  it("displays cockpit diff paths relative to the workspace root", () => {
    render(
      <CockpitDiffPane selection={selection} files={[makeSessionFile(1)]} workspaceRoot="/ws" />,
    );
    expect(screen.getByText(/repohub-gui\/src\/App\.tsx/)).toBeDefined();
  });

  it("does not render review/comment affordances in the diff pane header", () => {
    render(<CockpitDiffPane selection={selection} files={[makeSessionFile(1)]} />);
    expect(screen.queryByText(/Review/)).toBeNull();
    expect(screen.queryByText(/add comments/i)).toBeNull();
  });

  it("renders and toggles the follow-latest affordance", () => {
    const onFollowLatestChange = vi.fn();
    render(
      <CockpitDiffPane
        selection={selection}
        files={[makeSessionFile(1)]}
        followLatest={false}
        onFollowLatestChange={onFollowLatestChange}
      />,
    );

    fireEvent.click(screen.getByText("Pinned"));
    expect(onFollowLatestChange).toHaveBeenCalledWith(true);
  });

  it("shows newer overflow button when more than 5 edits", () => {
    render(<CockpitDiffPane selection={selection} files={[makeSessionFile(8)]} />);
    expect(screen.getByText(/newer/)).toBeDefined();
  });

  it("does not show newer overflow when 5 or fewer edits", () => {
    render(<CockpitDiffPane selection={selection} files={[makeSessionFile(3)]} />);
    expect(screen.queryByText(/newer/)).toBeNull();
    expect(screen.queryByText(/older/)).toBeNull();
  });
});
