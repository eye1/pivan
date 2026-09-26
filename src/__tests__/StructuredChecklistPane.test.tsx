import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ChecklistStructuredPane,
  TaskStatusCockpitMeta,
} from "../shared/ui/StructuredChecklistPane";
import type { ParsedChecklistDocument, ParsedChecklistItem } from "../shared/taskArtifacts";
import { parseChecklistDocument } from "../shared/documents/checklist-parser";
import { makeTaskArtifactTab, makeTaskSummary } from "./factories/index";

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

function makeItem(
  text: string,
  checked: boolean | null = null,
  children: ParsedChecklistItem[] = [],
): ParsedChecklistItem {
  return { text, checked, children, kind: children.length > 0 ? "group" : "item" };
}

function makeDocument(overrides: Partial<ParsedChecklistDocument> = {}): ParsedChecklistDocument {
  return {
    intro: "## T0048\n\nTest coverage task.",
    sections: [],
    whatsLeft: [],
    phases: [],
    outputs: [],
    narrativeSections: [],
    hasStructuredSurface: true,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// ChecklistSummaryBadge
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ChecklistItemTree
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ChecklistPhaseCard
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// ChecklistStructuredPane — natural mode
// ---------------------------------------------------------------------------

describe("ChecklistStructuredPane natural mode", () => {
  it("shows item-only cancellation and derived metadata, leaving pending children active", () => {
    const document = parseChecklistDocument(
      "## Status: 🟡 In progress\n**Progress:** 99%\n## Phases\n### Phase 1 — Work\n- [-] Parent\n  - [x] Finished\n  - [ ] Pending\n- [-] Removed",
    );
    const { container } = render(
      <ChecklistStructuredPane
        tab={makeTaskArtifactTab()}
        document={document}
        isWhatsLeftExpanded
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
      />,
    );
    expect(screen.getAllByLabelText("Cancelled")).toHaveLength(2);
    expect(screen.getByText("Derived progress: 50%")).toBeTruthy();
    expect(screen.queryByText(/99%/)).toBeNull();
    expect(container.querySelector(".phase-card.done")).toBeNull();
    expect(container.querySelectorAll(".checklist-check.todo")).toHaveLength(1);
  });
  it("renders intro section", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({ intro: "## Overview\n\nHello world." });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    expect(container.querySelector(".checklist-markdown-panel")).toBeDefined();
    expect(container.textContent).toContain("Hello world");
  });

  it("hides intro when empty", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({ intro: "" });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
  });

  it("renders What's left section", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      sections: [{ heading: "## What's left", body: "" }],
      whatsLeft: [makeItem("Phase 3 — Rust tests", false)],
    });
    render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={true}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    expect(screen.getByText("What's left")).toBeDefined();
    expect(screen.getByText("Phase 3 — Rust tests")).toBeDefined();
  });

  it("collapses What's left when not expanded", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      sections: [{ heading: "## What's left", body: "" }],
      whatsLeft: [makeItem("Task 1", false)],
    });
    render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    // Item should not be visible when collapsed
    expect(screen.queryByText("Task 1")).toBeNull();
  });

  it("toggles What's left on button click", () => {
    const tab = makeTaskArtifactTab();
    const onToggle = vi.fn();
    const doc = makeDocument({
      sections: [{ heading: "## What's left", body: "" }],
      whatsLeft: [makeItem("task", false)],
    });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={true}
        onToggleWhatsLeft={onToggle}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    const toggle = container.querySelector(".checklist-collapse-toggle");
    expect(toggle).toBeDefined();
    (toggle as HTMLElement)!.click();
    expect(onToggle).toHaveBeenCalled();
  });

  it("renders Phases section", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      sections: [{ heading: "## Phases", body: "" }],
      phases: [makeItem("*Phase 1 — Hook tests*", true, [makeItem("done", true)])],
    });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    expect(container.querySelector(".phase-list")).toBeDefined();
  });

  it("renders §Phase N heading sections", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      sections: [{ heading: "### Phase 1 — Hook tests", body: "Test details here." }],
    });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    expect(container.querySelector(".phase-card")).toBeDefined();
    expect(screen.getByText("Test details here.")).toBeDefined();
  });

  it("renders Outputs section", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      sections: [{ heading: "Outputs", body: "" }],
      outputs: [makeItem("Test files", false)],
    });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    // Outputs section renders with Deliverables eyebrow + Outputs title
    const eyebrow = container.querySelector(".checklist-panel-eyebrow");
    expect(eyebrow?.textContent).toBe("Deliverables");
    // Outputs items render inside checklist-item-tree
    const items = container.querySelectorAll(".checklist-item-text");
    const texts = Array.from(items).map((el) => el.textContent);
    expect(texts).toContain("Test files");
  });

  it("renders narrative sections as markdown", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      sections: [{ heading: "## Notes", body: "Some **bold** notes." }],
    });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="natural"
      />,
    );
    // Section heading is rendered verbatim (includes "## " prefix)
    const headings = container.querySelectorAll(".checklist-panel-title");
    const headingTexts = Array.from(headings).map((el) => el.textContent);
    expect(headingTexts.some((t) => t?.includes("Notes"))).toBe(true);
    expect(container.querySelector("strong")?.textContent).toBe("bold");
  });
});

// ---------------------------------------------------------------------------
// ChecklistStructuredPane — cockpit mode
// ---------------------------------------------------------------------------

describe("ChecklistStructuredPane cockpit mode", () => {
  it("excludes intro section", () => {
    const tab = makeTaskArtifactTab();
    const doc = makeDocument({
      intro: "## Overview\n\nShould be hidden.",
      sections: [
        { heading: "## Notes", body: "These are notes." },
        { heading: "## Phases", body: "" },
      ],
      phases: [makeItem("*Phase 1*", true)],
    });
    const { container } = render(
      <ChecklistStructuredPane
        tab={tab}
        document={doc}
        isWhatsLeftExpanded={false}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={vi.fn()}
        mode="cockpit"
      />,
    );
    // Intro should be hidden in cockpit mode
    expect(container.querySelector(".checklist-markdown-panel")).toBeNull();
    // Narrative section (Notes) before the first structured section should be excluded
    expect(screen.queryByText("Notes")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// TaskStatusCockpitMeta
// ---------------------------------------------------------------------------

describe("TaskStatusCockpitMeta", () => {
  it("renders task status badge and progress", () => {
    const task = makeTaskSummary({
      statusText: "🟡 In progress",
      progressPercent: 65,
      progressText: "65%",
    });
    const { container } = render(<TaskStatusCockpitMeta task={task} />);
    expect(container.querySelector(".task-status-cockpit-meta")).toBeDefined();
    expect(screen.getByText("65%")).toBeDefined();
  });

  it("handles null progress", () => {
    const task = makeTaskSummary({ progressPercent: null, progressText: null });
    const { container } = render(<TaskStatusCockpitMeta task={task} />);
    expect(container.querySelector(".task-status-cockpit-meta")).toBeDefined();
    expect(screen.getByText("0%")).toBeDefined();
  });
});
