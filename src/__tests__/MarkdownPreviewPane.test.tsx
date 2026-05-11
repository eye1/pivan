import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownPreviewPane } from "../components/MarkdownPreviewPane";
import { makeTaskArtifactTab } from "./factories";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const { mockIsChecklistPath, mockIsTracePath, mockParseChecklistDocument, mockParseTraceDocument } =
  vi.hoisted(() => ({
    mockIsChecklistPath: vi.fn(),
    mockIsTracePath: vi.fn(),
    mockParseChecklistDocument: vi.fn(),
    mockParseTraceDocument: vi.fn(),
  }));

vi.mock("../parsers", () => ({
  isChecklistPath: mockIsChecklistPath,
  isTracePath: mockIsTracePath,
  parseChecklistDocument: mockParseChecklistDocument,
  parseTraceDocument: mockParseTraceDocument,
}));

vi.mock("../components/StructuredChecklistPane", () => ({
  ChecklistStructuredPane: ({ mode }: { mode: string }) => (
    <div data-testid="checklist-structured-pane">Mode: {mode}</div>
  ),
}));

vi.mock("../components/StructuredTracePane", () => ({
  TracePreviewPane: () => <div data-testid="trace-preview-pane">Trace preview</div>,
}));

vi.mock("../sharedComponents", () => ({
  MarkdownContent: ({ content }: { content: string }) => (
    <div data-testid="markdown-content">{content}</div>
  ),
}));

// ---------------------------------------------------------------------------
// MarkdownPreviewPane
// ---------------------------------------------------------------------------

describe("MarkdownPreviewPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockIsChecklistPath.mockReturnValue(false);
    mockIsTracePath.mockReturnValue(false);
    mockParseChecklistDocument.mockReturnValue({
      hasStructuredSurface: false,
      intro: "",
      sections: [],
      whatsLeft: [],
      phases: [],
      outputs: [],
      narrativeSections: [],
    });
    mockParseTraceDocument.mockReturnValue({ hasStructuredSurface: false, intro: "", entries: [] });
  });

  it("renders ChecklistStructuredPane for checklist paths with structured surface", () => {
    mockIsChecklistPath.mockReturnValue(true);
    mockParseChecklistDocument.mockReturnValue({
      hasStructuredSurface: true,
      intro: "",
      sections: [],
      whatsLeft: [],
      phases: [],
      outputs: [],
      narrativeSections: [],
    });
    const tab = makeTaskArtifactTab({
      path: "/ws/epics/E0007/T001/checklist.md",
      content: "checklist doc",
    });
    render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={true}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(screen.getByTestId("checklist-structured-pane")).toBeDefined();
  });

  it("renders TracePreviewPane for trace paths with structured surface", () => {
    mockIsTracePath.mockReturnValue(true);
    mockParseTraceDocument.mockReturnValue({ hasStructuredSurface: true, intro: "", entries: [] });
    const tab = makeTaskArtifactTab({
      path: "/ws/epics/E0007/T001/v1/trace.md",
      content: "trace doc",
    });
    render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(screen.getByTestId("trace-preview-pane")).toBeDefined();
  });

  it("falls back to plain markdown when path is neither checklist nor trace", () => {
    const tab = makeTaskArtifactTab({
      path: "/ws/epics/E0007/T001/v1/plan.md",
      content: "# Plan content",
    });
    render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(screen.getByTestId("markdown-content")).toBeDefined();
  });

  it("falls back to plain markdown when parsed document has no structured surface", () => {
    mockIsChecklistPath.mockReturnValue(true);
    mockParseChecklistDocument.mockReturnValue({
      hasStructuredSurface: false,
      intro: "",
      sections: [],
      whatsLeft: [],
      phases: [],
      outputs: [],
      narrativeSections: [],
    });
    const tab = makeTaskArtifactTab({
      path: "/ws/epics/E0007/T001/checklist.md",
      content: "plain content",
    });
    render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(screen.getByTestId("markdown-content")).toBeDefined();
  });
});
