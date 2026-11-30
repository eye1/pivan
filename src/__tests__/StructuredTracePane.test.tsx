import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TracePreviewPane } from "../shared/ui/StructuredTracePane";
import type { ParsedTraceDocument, ParsedTraceEntry } from "../shared/taskArtifacts";
import { makeTaskArtifactTab } from "./factories/index";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

const workspace = await vi.hoisted(async () => {
  const { createWorkspaceMocks } = await import("./factories/workspaceMocks");
  return createWorkspaceMocks({
    readWorkspaceAssetDataUrl: async () => "data:image/png;base64,abc",
  });
});
vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: workspace.mocks.readWorkspaceAssetDataUrl,
}));
beforeEach(() => workspace.reset());

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEntry(overrides: Partial<ParsedTraceEntry> = {}): ParsedTraceEntry {
  return {
    heading: "2026-05-08 14:35 — Task approved, Phase 1 started",
    body: "Task approved by operator.\n\nLock acquired.",
    sourceIndex: 0,
    ...overrides,
  };
}

function makeDocument(entries: ParsedTraceEntry[]): ParsedTraceDocument {
  return {
    intro: "## Trace\n\nSession log for T0048.",
    entries,
    hasStructuredSurface: true,
  };
}

// ---------------------------------------------------------------------------
// TraceEntryCard
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// TracePreviewPane
// ---------------------------------------------------------------------------

describe("TracePreviewPane", () => {
  it("renders empty state with zero entries", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument([]);
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(container.querySelector(".trace-overview-bar")).toBeDefined();
    expect(screen.getByText("0")).toBeDefined();
  });

  it("renders multiple entries newest-first", () => {
    const tab = makeTaskArtifactTab();
    const entries = [
      makeEntry({ heading: "2026-05-07 10:00 — First entry", sourceIndex: 0 }),
      makeEntry({ heading: "2026-05-08 14:35 — Second entry", sourceIndex: 1 }),
    ];
    const doc = makeDocument(entries);
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    // Newest-first: the entry with "Second entry" should appear first
    const cards = container.querySelectorAll(".trace-entry-card");
    expect(cards.length).toBe(2);
    expect(cards[0].textContent).toContain("Latest entry");
    expect(cards[0].textContent).toContain("Second entry");
  });

  it("renders intro section when non-empty", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument([makeEntry()]);
    doc.intro = "## Trace\n\nSession log.";
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(container.querySelector(".checklist-markdown-panel")).toBeDefined();
  });

  it("hides intro section when empty", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument([makeEntry()]);
    doc.intro = "";
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
  });

  it("shows entry labels by default", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument([makeEntry({ sourceIndex: 0 }), makeEntry({ sourceIndex: 1 })]);
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    const eyebrows = Array.from(container.querySelectorAll(".trace-entry-eyebrow")).map(
      (node) => node.textContent,
    );
    expect(eyebrows).toEqual(["Latest entry", "Trace entry"]);
  });

  it("hides entry labels when opted out while keeping timestamps and content", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument([
      makeEntry({ heading: "2026-05-07 10:00 — Older", body: "Older body", sourceIndex: 0 }),
      makeEntry({ heading: "2026-05-08 14:35 — Newer", body: "Newer body", sourceIndex: 1 }),
    ]);
    const { container } = render(
      <TracePreviewPane
        tab={tab}
        document={doc}
        showEntryLabels={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(container.querySelectorAll(".trace-entry-eyebrow")).toHaveLength(0);
    const cards = container.querySelectorAll(".trace-entry-card");
    expect(cards[0].textContent).toContain("Newer body");
    expect(cards[1].textContent).toContain("Older body");
    expect(cards[0].querySelector(".trace-entry-timestamp")?.textContent).toBe("2026-05-08 14:35");
  });

  it("shows correct entry count", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument([
      makeEntry({ sourceIndex: 0 }),
      makeEntry({ sourceIndex: 1 }),
      makeEntry({ sourceIndex: 2 }),
    ]);
    render(<TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />);
    expect(screen.getByText("3")).toBeDefined();
  });
});
