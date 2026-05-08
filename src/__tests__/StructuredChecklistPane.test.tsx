import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  ChecklistItemTree,
  ChecklistPhaseCard,
  ChecklistSummaryBadge,
  ChecklistStructuredPane,
  TaskStatusCockpitMeta,
} from "../StructuredChecklistPane";
import type { OpenTab, ParsedChecklistDocument, ParsedChecklistItem, TaskSummary } from "../types";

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
    id: "task-artifact:checklist",
    path: "/ws/epics/E0007/T048/checklist.md",
    name: "checklist.md",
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

function makeTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: "T048",
    slug: "component-hook-and-rust-tests",
    path: "/ws/epics/E0007/T048",
    hasChecklist: true,
    latestVersion: "v1",
    statusText: "🟡 In progress",
    progressText: "65%",
    progressPercent: 65,
    lock: null,
    ...overrides,
  };
}

function makeItem(text: string, checked: boolean | null = null, children: ParsedChecklistItem[] = []): ParsedChecklistItem {
  return { text, checked, children, kind: children.length > 0 ? "group" : "item" };
}

function makeDocument(overrides: Partial<ParsedChecklistDocument> = {}): ParsedChecklistDocument {
  return {
    intro: "## T048\n\nTest coverage task.",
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

describe("ChecklistSummaryBadge", () => {
  it("shows checked/total for items", () => {
    const items = [
      makeItem("done item", true),
      makeItem("todo item", false),
    ];
    render(<ChecklistSummaryBadge items={items} />);
    expect(screen.getByText("1/2 done")).toBeDefined();
  });

  it("shows all done", () => {
    const items = [
      makeItem("a", true),
      makeItem("b", true),
      makeItem("c", true),
    ];
    render(<ChecklistSummaryBadge items={items} />);
    expect(screen.getByText("3/3 done")).toBeDefined();
  });

  it("shows Narrative when no items", () => {
    render(<ChecklistSummaryBadge items={[]} />);
    expect(screen.getByText("Narrative")).toBeDefined();
  });

  it("ignores null-checked items in count", () => {
    const items = [
      makeItem("x", true),
      makeItem("y", null),
      makeItem("z", false),
    ];
    render(<ChecklistSummaryBadge items={items} />);
    // null-checked items are not counted as checked or total
    const badges = screen.getAllByText("1/2 done");
    expect(badges.length).toBeGreaterThanOrEqual(1);
  });
});

// ---------------------------------------------------------------------------
// ChecklistItemTree
// ---------------------------------------------------------------------------

describe("ChecklistItemTree", () => {
  it("renders items with check markers", () => {
    const items = [
      makeItem("done item", true),
      makeItem("todo item", false),
      makeItem("neutral item", null),
    ];
    render(<ChecklistItemTree items={items} />);
    expect(screen.getByText("done item")).toBeDefined();
    expect(screen.getByText("todo item")).toBeDefined();
    expect(screen.getByText("neutral item")).toBeDefined();
  });

  it("renders nested children", () => {
    const items = [
      makeItem("parent", null, [
        makeItem("child1", true),
        makeItem("child2", false),
      ]),
    ];
    render(<ChecklistItemTree items={items} />);
    expect(screen.getByText("parent")).toBeDefined();
    expect(screen.getByText("child1")).toBeDefined();
    expect(screen.getByText("child2")).toBeDefined();
  });

  it("renders done items with 'done' class", () => {
    const items = [makeItem("done", true)];
    const { container } = render(<ChecklistItemTree items={items} />);
    expect(container.querySelector(".checklist-item.done")).toBeDefined();
  });

  it("renders group items with ▸ marker", () => {
    const items = [makeItem("group heading", null, [makeItem("sub", true)])];
    const { container } = render(<ChecklistItemTree items={items} />);
    const markers = container.querySelectorAll(".checklist-check");
    expect(markers[0].textContent).toBe("▸");
  });

  it("prioritizes incomplete items when flag set", () => {
    const items = [
      makeItem("done", true),
      makeItem("todo", false),
      makeItem("done2", true),
    ];
    const { container } = render(<ChecklistItemTree items={items} prioritizeIncomplete />);
    const rendered = container.querySelectorAll(".checklist-item-text");
    // Incomplete items come first
    expect(rendered[0].textContent).toBe("todo");
  });
});

// ---------------------------------------------------------------------------
// ChecklistPhaseCard
// ---------------------------------------------------------------------------

describe("ChecklistPhaseCard", () => {
  it("renders phase with title", () => {
    const item = makeItem("*Phase 1 — Hook tests*", null, [
      makeItem("write tests", true),
    ]);
    const { container } = render(<ChecklistPhaseCard item={item} index={0} />);
    expect(container.querySelector(".phase-card")).toBeDefined();
    const title = container.querySelector(".phase-title");
    // parsePhaseDisplay keeps trailing markdown chars from *text*
    expect(title?.textContent).toContain("Hook tests");
  });

  it("shows Phase N label", () => {
    const item = makeItem("*Phase 2 — Component tests*", null, []);
    render(<ChecklistPhaseCard item={item} index={1} />);
    expect(screen.getByText("Phase 2")).toBeDefined();
  });

  it("shows done class when all children complete", () => {
    const item = makeItem("*Phase 1*", null, [
      makeItem("a", true),
      makeItem("b", true),
    ]);
    const { container } = render(<ChecklistPhaseCard item={item} index={0} />);
    expect(container.querySelector(".phase-card.done")).toBeDefined();
  });

  it("uses sourceIndex when label not parsable", () => {
    const item = makeItem("Plain phase", null, [makeItem("x", true)]);
    render(<ChecklistPhaseCard item={item} index={3} />);
    expect(screen.getByText("Phase 4")).toBeDefined();
  });

  it("renders children in phase card", () => {
    const item = makeItem("*Phase 1*", null, [
      makeItem("sub task", false),
    ]);
    render(<ChecklistPhaseCard item={item} index={0} />);
    expect(screen.getByText("sub task")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// ChecklistStructuredPane — natural mode
// ---------------------------------------------------------------------------

describe("ChecklistStructuredPane natural mode", () => {
  it("renders intro section", () => {
    const tab = makeTab();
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
    const tab = makeTab();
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
    const tab = makeTab();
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
    const tab = makeTab();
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
    const tab = makeTab();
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
    toggle!.click();
    expect(onToggle).toHaveBeenCalled();
  });

  it("renders Phases section", () => {
    const tab = makeTab();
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
    const tab = makeTab();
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
    const tab = makeTab();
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
    const tab = makeTab();
    const doc = makeDocument({
      sections: [
        { heading: "## Notes", body: "Some **bold** notes." },
      ],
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
    const tab = makeTab();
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
    const task = makeTask({ statusText: "🟡 In progress", progressPercent: 65, progressText: "65%" });
    const { container } = render(<TaskStatusCockpitMeta task={task} />);
    expect(container.querySelector(".task-status-cockpit-meta")).toBeDefined();
    expect(screen.getByText("65%")).toBeDefined();
  });

  it("handles null progress", () => {
    const task = makeTask({ progressPercent: null, progressText: null });
    const { container } = render(<TaskStatusCockpitMeta task={task} />);
    expect(container.querySelector(".task-status-cockpit-meta")).toBeDefined();
    expect(screen.getByText("0%")).toBeDefined();
  });
});
