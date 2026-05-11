import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

// ---------------------------------------------------------------------------
// MarkdownPreviewPane routing
// ---------------------------------------------------------------------------

describe("MarkdownPreviewPane", () => {
  it("renders plain markdown for non-checklist, non-trace .md files", async () => {
    const { MarkdownPreviewPane } = await import("../components/MarkdownPreviewPane");

    const tab = {
      id: "project-file:/ws/notes.md",
      path: "/ws/notes.md",
      name: "notes.md",
      content: "# Notes\n\nHello world",
      savedContent: "# Notes\n\nHello world",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: false,
      kind: "project-file" as const,
    };

    const onLink = vi.fn();
    const { container } = render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={true}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={onLink}
      />,
    );

    expect(container.querySelector(".markdown-preview")).toBeDefined();
    expect(container.querySelector("h1")?.textContent).toBe("Notes");
  });

  it("renders structured checklist for checklist.md files", async () => {
    const { MarkdownPreviewPane } = await import("../components/MarkdownPreviewPane");

    const content = `# T001 — Test Task

## Status: 🟡 In progress
**Progress:** 50%

## What's left

- [ ] Phase 1 — Do thing
- [ ] Phase 2 — Do other thing

## Phases

### Phase 1 — Do thing

- [x] Step 1
- [ ] Step 2

### Phase 2 — Do other thing

- [ ] Step A
- [ ] Step B
`;

    const tab = {
      id: "task-artifact:/ws/epics/E0001-test/T001-test/checklist.md",
      path: "/ws/epics/E0001-test/T001-test/checklist.md",
      name: "checklist.md",
      content,
      savedContent: content,
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "task-artifact" as const,
    };

    const onLink = vi.fn();
    const { container } = render(
      <MarkdownPreviewPane
        tab={tab}
        isWhatsLeftExpanded={true}
        onToggleWhatsLeft={vi.fn()}
        onOpenMarkdownLink={onLink}
      />,
    );

    expect(container.textContent).toContain("Do thing");
    expect(container.textContent).toContain("Do other thing");
  });
});

// ---------------------------------------------------------------------------
// TaskStatusCockpitMeta
// ---------------------------------------------------------------------------

describe("TaskStatusCockpitMeta", () => {
  it("renders status badge and progress bar", async () => {
    const { TaskStatusCockpitMeta } = await import("../components/StructuredChecklistPane");

    const task = {
      id: "T001",
      slug: "test",
      path: "/ws/epics/E0001-test/T001-test",
      hasChecklist: true,
      latestVersion: "v1",
      statusText: "🟡 In progress",
      progressText: "60%",
      progressPercent: 60,
      lock: null,
    };

    render(<TaskStatusCockpitMeta task={task} />);
    expect(screen.getByText("Active")).toBeDefined();
    expect(screen.getByText("60%")).toBeDefined();
  });

  it("shows 0% for missing progress", async () => {
    const { TaskStatusCockpitMeta } = await import("../components/StructuredChecklistPane");

    const task = {
      id: "T001",
      slug: "test",
      path: "/ws/epics/E0001-test/T001-test",
      hasChecklist: true,
      latestVersion: "v1",
      statusText: "🔵 Proposed",
      progressText: null,
      progressPercent: null,
      lock: null,
    };

    render(<TaskStatusCockpitMeta task={task} />);
    expect(screen.getByText("0%")).toBeDefined();
    expect(screen.getByText("Proposed")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// TraceEntryCard
// ---------------------------------------------------------------------------

describe("TraceEntryCard", () => {
  it("renders a trace entry with heading and markdown body", async () => {
    const { TraceEntryCard } = await import("../components/StructuredTracePane");

    const tab = {
      id: "task-artifact:/ws/trace.md",
      path: "/ws/epics/E0001-test/T001-test/v1/trace.md",
      name: "trace.md",
      content: "",
      savedContent: "",
      isDirty: false,
      language: "markdown",
      isMarkdown: true,
      isImage: false,
      imageUrl: null,
      isReadOnly: true,
      kind: "task-artifact" as const,
    };

    const entry = {
      heading: "### 2026-01-15 10:30 — Phase 1 complete",
      body: "Finished all Phase 1 items. Moving to Phase 2.",
      sourceIndex: 0,
    };

    const { container } = render(
      <TraceEntryCard tab={tab} entry={entry} isLatest={true} onOpenMarkdownLink={vi.fn()} />,
    );

    expect(container.querySelector(".trace-entry-card")).toBeDefined();
    expect(container.textContent).toContain("Phase 1 complete");
    expect(container.textContent).toContain("Finished all Phase 1 items");
  });
});

// ---------------------------------------------------------------------------
// CockpitDiffPane — pure helpers
// ---------------------------------------------------------------------------

describe("CockpitDiffPane — pure helpers", () => {
  it("cockpitDiffKey produces consistent key strings", async () => {
    const { cockpitDiffKey } = await import("../lib/cockpitDiffModel");
    expect(cockpitDiffKey("t1", 0, "/a.ts")).toBe("t1:0:/a.ts");
    expect(cockpitDiffKey("t1", "total", "/a.ts")).toBe("t1:total:/a.ts");
  });

  it("cockpitDiffModelPaths returns originalModelPath and modifiedModelPath", async () => {
    const { cockpitDiffModelPaths } = await import("../lib/cockpitDiffModel");
    const result = cockpitDiffModelPaths("t1", 0, "/a.ts");
    expect(result.originalModelPath).toBeTruthy();
    expect(result.modifiedModelPath).toBeTruthy();
    expect(result.originalModelPath).toContain("t1/0//a.ts");
  });
});
