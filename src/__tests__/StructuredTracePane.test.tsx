import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { TraceEntryCard, TracePreviewPane } from "../StructuredTracePane";
import type { OpenTab, ParsedTraceDocument, ParsedTraceEntry } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTab(overrides: Partial<OpenTab> = {}): OpenTab {
  return {
    id: "task-artifact:trace",
    path: "/ws/epics/E0007/T001/v1/trace.md",
    name: "trace.md",
    content: "",
    savedContent: "",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: true,
    kind: "task-artifact",
    ...overrides,
  } as OpenTab;
}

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
    intro: "## Trace\n\nSession log for T048.",
    entries,
    hasStructuredSurface: true,
  };
}

// ---------------------------------------------------------------------------
// TraceEntryCard
// ---------------------------------------------------------------------------

describe("TraceEntryCard", () => {
  it("renders entry heading as title", () => {
    const tab = makeTab();
    const entry = makeEntry({ heading: "2026-05-08 14:35 — Phase 1 done" });
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    const title = container.querySelector(".trace-entry-title");
    expect(title?.textContent).toBe("Phase 1 done");
  });

  it("renders latest entry badge", () => {
    const tab = makeTab();
    const entry = makeEntry();
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={true}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    const eyebrow = container.querySelector(".trace-entry-eyebrow");
    expect(eyebrow?.textContent).toBe("Latest entry");
  });

  it("renders non-latest entry badge", () => {
    const tab = makeTab();
    const entry = makeEntry();
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    const eyebrow = container.querySelector(".trace-entry-eyebrow");
    expect(eyebrow?.textContent).toBe("Trace entry");
  });

  it("renders timestamp from heading", () => {
    const tab = makeTab();
    const entry = makeEntry({ heading: "2026-05-08 14:51 — Phase 1 complete" });
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    const ts = container.querySelector(".trace-entry-timestamp");
    expect(ts?.textContent).toBe("2026-05-08 14:51");
  });

  it("renders body content as markdown", () => {
    const tab = makeTab({ content: "**bold**" });
    const entry = makeEntry({ body: "**bold**" });
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(container.querySelector("strong")?.textContent).toBe("bold");
  });

  it("skips rendering body when empty", () => {
    const tab = makeTab();
    const entry = makeEntry({ body: "" });
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    // No markdown content rendered for empty body
    expect(container.querySelector(".markdown-content")).toBeNull();
  });

  it("handles heading without note separator", () => {
    const tab = makeTab();
    const entry = makeEntry({ heading: "Plain heading without separator" });
    const { container } = render(
      <TraceEntryCard
        tab={tab}
        entry={entry}
        isLatest={false}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    const title = container.querySelector(".trace-entry-title");
    expect(title?.textContent).toBe("Plain heading without separator");
  });
});

// ---------------------------------------------------------------------------
// TracePreviewPane
// ---------------------------------------------------------------------------

describe("TracePreviewPane", () => {
  it("renders empty state with zero entries", () => {
    const tab = makeTab();
    const doc = makeDocument([]);
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(container.querySelector(".trace-overview-bar")).toBeDefined();
    expect(screen.getByText("0")).toBeDefined();
  });

  it("renders multiple entries newest-first", () => {
    const tab = makeTab();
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
    const tab = makeTab();
    const doc = makeDocument([makeEntry()]);
    doc.intro = "## Trace\n\nSession log.";
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(container.querySelector(".checklist-markdown-panel")).toBeDefined();
  });

  it("hides intro section when empty", () => {
    const tab = makeTab();
    const doc = makeDocument([makeEntry()]);
    doc.intro = "";
    const { container } = render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
  });

  it("shows correct entry count", () => {
    const tab = makeTab();
    const doc = makeDocument([
      makeEntry({ sourceIndex: 0 }),
      makeEntry({ sourceIndex: 1 }),
      makeEntry({ sourceIndex: 2 }),
    ]);
    render(
      <TracePreviewPane tab={tab} document={doc} onOpenMarkdownLink={vi.fn()} />,
    );
    expect(screen.getByText("3")).toBeDefined();
  });
});
