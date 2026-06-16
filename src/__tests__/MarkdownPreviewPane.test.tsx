import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { MarkdownPreviewPane } from "../components/MarkdownPreviewPane";
import { makeTaskArtifactTab } from "./factories";
import type { OpenTab } from "../types";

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

function makeAiMessageTab(overrides: Partial<OpenTab> = {}): OpenTab {
  return {
    id: "ai-message:assistant-1",
    path: "/ws/__pi_rpc_activity__.md",
    name: "Assistant message",
    content: "# Assistant output\n\n- Bullet with `code` and [link](https://example.com)",
    savedContent: "# Assistant output\n\n- Bullet with `code` and [link](https://example.com)",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "ai-message",
    aiMessageKind: "assistant",
    aiMessageTs: 1,
    ...overrides,
  } as OpenTab;
}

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
    expect(container.querySelector(".assistant-message-markdown-preview")).toBeNull();
  });

  it("uses the scoped Pi markdown presentation for opened Assistant message tabs", () => {
    const tab = makeAiMessageTab();
    const { container } = render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );

    expect(container.querySelector(".assistant-message-preview-wrapper")).not.toBeNull();
    const preview = container.querySelector(".markdown-preview");
    expect(preview?.classList.contains("assistant-message-markdown-preview")).toBe(true);
    expect(preview?.classList.contains("pi-entry-markdown")).toBe(true);
  });

  it("keeps the Markdown preview and Monaco editor themes black and compact", () => {
    const appCss = readFileSync(resolve(__dirname, "../App.css"), "utf-8");
    expect(appCss).toMatch(/\.markdown-preview\s*\{[^}]*background:\s*#090a0c;/s);
    expect(appCss).toMatch(/\.markdown-preview\s*\{[^}]*line-height:\s*1\.38;/s);
    expect(appCss).toMatch(/\.markdown-preview p,[\s\S]*margin-bottom:\s*0\.65em;/);
    expect(appCss).toMatch(/\.editor-pane\s*\{[^}]*background:\s*#090a0c;/s);
    expect(appCss).toContain(".monaco-editor-background");
    expect(appCss).toContain("background-color: #090a0c !important");
  });

  it("keeps Assistant message markdown styling scoped away from normal Markdown previews", () => {
    const appCss = readFileSync(resolve(__dirname, "../App.css"), "utf-8");
    expect(appCss).toMatch(/\.pi-entry-markdown\s*\{[^}]*line-height:\s*1\.2;/s);
    expect(appCss).toMatch(
      /\.assistant-message-markdown-preview \.markdown-link-button\s*\{[^}]*border-bottom:/s,
    );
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
