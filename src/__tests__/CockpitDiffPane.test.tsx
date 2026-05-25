import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { cockpitDiffKey, cockpitDiffModelPaths } from "../lib/cockpit";
import { CockpitDiffPane } from "../components/CockpitDiffPane";
import type { CockpitDiffSelection, CockpitTurn, EditRecord } from "../types";
import { makeCockpitTurn, makeTurnFile } from "./factories";

// ---------------------------------------------------------------------------
// cockpitDiffKey
// ---------------------------------------------------------------------------

describe("cockpitDiffKey", () => {
  it("is stable for identical inputs", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    expect(k1).toBe(k2);
  });

  it("changes when turnId changes", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-2", 0, "path/to/file.ts");
    expect(k1).not.toBe(k2);
  });

  it("changes when editIdx changes", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", 1, "path/to/file.ts");
    expect(k1).not.toBe(k2);
  });

  it("changes when editIdx is 'total'", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", "total", "path/to/file.ts");
    expect(k1).not.toBe(k2);
  });

  it("changes when path changes", () => {
    const k1 = cockpitDiffKey("turn-1", 0, "path/to/file.ts");
    const k2 = cockpitDiffKey("turn-1", 0, "path/to/other.ts");
    expect(k1).not.toBe(k2);
  });

  it("all dimensions are distinct", () => {
    const a = cockpitDiffKey("A", 0, "x");
    const b = cockpitDiffKey("B", 0, "x");
    const c = cockpitDiffKey("A", 1, "x");
    const d = cockpitDiffKey("A", 0, "y");
    const distinct = new Set([a, b, c, d]);
    expect(distinct.size).toBe(4);
  });
});

// ---------------------------------------------------------------------------
// cockpitDiffModelPaths
// ---------------------------------------------------------------------------

describe("cockpitDiffModelPaths", () => {
  it("original and modified paths differ", () => {
    const paths = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    expect(paths.originalModelPath).not.toBe(paths.modifiedModelPath);
    expect(paths.originalModelPath).toContain("cockpit-original");
    expect(paths.modifiedModelPath).toContain("cockpit-modified");
  });

  it("paths change when turnId changes", () => {
    const p1 = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    const p2 = cockpitDiffModelPaths("turn-2", 0, "file.ts");
    expect(p1.originalModelPath).not.toBe(p2.originalModelPath);
  });

  it("paths change when editIdx changes", () => {
    const p1 = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    const p2 = cockpitDiffModelPaths("turn-1", 1, "file.ts");
    expect(p1.originalModelPath).not.toBe(p2.originalModelPath);
  });

  it("paths change when path changes", () => {
    const p1 = cockpitDiffModelPaths("turn-1", 0, "file.ts");
    const p2 = cockpitDiffModelPaths("turn-1", 0, "other.ts");
    expect(p1.originalModelPath).not.toBe(p2.originalModelPath);
  });

  it("key matches model path dimensions", () => {
    const paths = cockpitDiffModelPaths("turn-1", 2, "dir/file.ts");
    // Both original and modified paths contain the key's identifying segment
    const segment = "turn-1/2/v0/dir/file.ts";
    expect(paths.originalModelPath).toContain(segment);
    expect(paths.modifiedModelPath).toContain(segment);
  });
});

// ---------------------------------------------------------------------------
// CockpitDiffPane component rendering
// ---------------------------------------------------------------------------

const { mockDiffEditor } = vi.hoisted(() => ({
  mockDiffEditor: vi.fn((props: { original: string; modified: string; options?: unknown }) => (
    <div
      data-testid="mock-diff-editor"
      data-original={props.original}
      data-modified={props.modified}
      data-options={JSON.stringify(props.options)}
    />
  )),
}));

vi.mock("@monaco-editor/react", () => ({
  DiffEditor: mockDiffEditor,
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
    const diff = screen.getByTestId("mock-diff-editor");
    expect(diff).toBeDefined();
    expect(diff.getAttribute("data-original")).toBe("original content");
    expect(diff.getAttribute("data-modified")).toBe("modified content");
    expect(diff.getAttribute("data-options")).toContain('"renderSideBySide":false');
    expect(diff.getAttribute("data-options")).toContain('"renderIndicators":true');
    expect(diff.getAttribute("data-options")).toContain("hideUnchangedRegions");
    expect(diff.getAttribute("data-options")).toContain("contextLineCount");
    // Should show the total button for multi-edit files
    expect(screen.getByText("∑ total")).toBeDefined();
  });

  it("hides total button for hunk-sourced Pi tool-result diffs", () => {
    const turn = makeTurnWithEdits(3, "pi-rpc-tool-result-diff");
    const selection: CockpitDiffSelection = {
      turnId: "turn-1",
      path: "/ws/repohub-gui/src/App.tsx",
    };
    render(<CockpitDiffPane {...defaultProps} selection={selection} turns={[turn]} />);
    expect(screen.queryByText("∑ total")).toBeNull();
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
