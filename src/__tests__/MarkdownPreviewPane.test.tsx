import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarkdownPreviewPane } from "../features/editor/ui/MarkdownPreviewPane";
import { makeTaskArtifactTab } from "./factories/index";
import { readAppCssWithImports } from "./test-utils";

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

vi.mock("../parsers/path-helpers", () => ({
  isChecklistPath: mockIsChecklistPath,
  isTracePath: mockIsTracePath,
}));
vi.mock("../shared/documents/checklist-parser", () => ({
  parseChecklistDocument: mockParseChecklistDocument,
}));
vi.mock("../shared/documents/trace-parser", () => ({
  parseTraceDocument: mockParseTraceDocument,
}));

vi.mock("../shared/ui/StructuredChecklistPane", () => ({
  ChecklistStructuredPane: ({ mode }: { mode: string }) => (
    <div data-testid="checklist-structured-pane">Mode: {mode}</div>
  ),
}));

vi.mock("../shared/ui/StructuredTracePane", () => ({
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
      path: "/ws/epics/E0007/T0001/checklist.md",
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
      path: "/ws/epics/E0007/T0001/trace.md",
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
      path: "/ws/epics/E0007/T0001/plan.md",
      content: "# Plan content",
    });
    const { container } = render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(screen.getByTestId("markdown-content")).toBeDefined();
    expect(
      container.querySelector(".markdown-preview")?.classList.contains("pi-entry-markdown"),
    ).toBe(false);
  });

  it("keeps the Markdown preview and Monaco editor themes black and compact", () => {
    const appCss = readAppCssWithImports();
    expect(appCss).toMatch(/\.markdown-preview\s*\{[^}]*background:\s*#090a0c;/s);
    expect(appCss).toMatch(/\.markdown-preview\s*\{[^}]*line-height:\s*1\.38;/s);
    expect(appCss).toMatch(/\.markdown-preview p,[\s\S]*margin-bottom:\s*0\.65em;/);
    expect(appCss).toMatch(/\.editor-pane\s*\{[^}]*background:\s*#090a0c;/s);
    expect(appCss).toContain(".monaco-editor-background");
    expect(appCss).toContain("background-color: #090a0c !important");
  });

  it("keeps Pi entry markdown scoped to Pi surfaces only", () => {
    const appCss = readAppCssWithImports();
    expect(appCss).toMatch(/\.pi-entry-markdown\s*\{[^}]*line-height:\s*1\.2;/s);
    expect(appCss).not.toMatch(/\.markdown-preview\.pi-entry-markdown\s*\{/);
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
      path: "/ws/epics/E0007/T0001/checklist.md",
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
