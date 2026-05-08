import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import {
  EmptyState,
  TaskStatusBadge,
  TaskProgressBar,
  MarkdownContent,
} from "../components";
import type { OpenTab, TaskSummary } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeTask(overrides: Partial<TaskSummary> = {}): TaskSummary {
  return {
    id: "T001",
    slug: "test-task",
    path: "/ws/epics/E0001-test/T001-test",
    hasChecklist: true,
    latestVersion: "v2",
    statusText: "In progress",
    progressText: "60%",
    progressPercent: 60,
    lock: null,
    ...overrides,
  };
}

function makeProjectTab(overrides: Partial<OpenTab> = {}): OpenTab {
  return {
    id: "project-file:/ws/readme.md",
    path: "/ws/readme.md",
    name: "readme.md",
    content: "# Hello",
    savedContent: "# Hello",
    isDirty: false,
    language: "markdown",
    isMarkdown: true,
    isImage: false,
    imageUrl: null,
    isReadOnly: false,
    kind: "project-file",
    ...overrides,
  } as OpenTab;
}

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

describe("EmptyState", () => {
  it("renders title and body", () => {
    render(<EmptyState title="Nothing here" body="Try opening a file first." />);
    expect(screen.getByText("Nothing here")).toBeDefined();
    expect(screen.getByText("Try opening a file first.")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// TaskStatusBadge
// ---------------------------------------------------------------------------

describe("TaskStatusBadge", () => {
  it("renders compact status for an in-progress task (🟡 → Active)", () => {
    const task = makeTask({ statusText: "🟡 In progress" });
    render(<TaskStatusBadge task={task} />);
    const badge = screen.getByText("Active");
    expect(badge).toBeDefined();
    expect(badge.className).toContain("task-status-badge");
  });

  it("renders compact status for a done task (✅ → Done)", () => {
    const task = makeTask({ statusText: "✅ Done" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Done")).toBeDefined();
  });

  it("renders compact status for a proposed task (🔵 → Proposed)", () => {
    const task = makeTask({ statusText: "🔵 Proposed" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Proposed")).toBeDefined();
  });

  it("renders compact status for a cancelled task (❌ → Cancelled)", () => {
    const task = makeTask({ statusText: "❌ Cancelled" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Cancelled")).toBeDefined();
  });

  it("renders compact status for a blocked task (🔴 → Todo)", () => {
    const task = makeTask({ statusText: "🔴 Blocked" });
    render(<TaskStatusBadge task={task} />);
    expect(screen.getByText("Todo")).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// TaskProgressBar
// ---------------------------------------------------------------------------

describe("TaskProgressBar", () => {
  it("renders progress from TaskSummary", () => {
    const task = makeTask({ progressPercent: 75, progressText: "75%" });
    const { container } = render(<TaskProgressBar task={task} />);
    const bar = container.querySelector(".task-progress");
    expect(bar).toBeDefined();
    expect(bar!.getAttribute("aria-label")).toBe("75%");
    const fill = container.querySelector(".task-progress-fill");
    expect(fill).toBeDefined();
    expect((fill as HTMLElement).style.width).toBe("75%");
  });

  it("uses explicit percent override", () => {
    const task = makeTask({ progressPercent: 50 });
    const { container } = render(<TaskProgressBar task={task} percent={90} progressText="90%" />);
    const fill = container.querySelector(".task-progress-fill");
    expect((fill as HTMLElement).style.width).toBe("90%");
  });

  it("defaults to 0% for null percent", () => {
    const task = makeTask({ progressPercent: null, progressText: null });
    const { container } = render(<TaskProgressBar task={task} />);
    const fill = container.querySelector(".task-progress-fill");
    expect((fill as HTMLElement).style.width).toBe("0%");
  });

  it("renders without a task using explicit props", () => {
    const { container } = render(<TaskProgressBar percent={42} progressText="42%" />);
    const bar = container.querySelector(".task-progress");
    expect(bar!.getAttribute("aria-label")).toBe("42%");
  });
});

// ---------------------------------------------------------------------------
// MarkdownContent
// ---------------------------------------------------------------------------

describe("MarkdownContent", () => {
  it("renders markdown content to HTML", () => {
    const tab = makeProjectTab({ content: "# Hello\n\nWorld" });
    const onOpenMarkdownLink = vi.fn();
    const { container } = render(
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />,
    );
    // react-markdown renders an h1 for "# Hello"
    expect(container.querySelector("h1")?.textContent).toBe("Hello");
    expect(container.querySelector("p")?.textContent).toBe("World");
  });

  it("renders links as buttons that call onOpenMarkdownLink", () => {
    const tab = makeProjectTab({ content: "[click me](https://example.com)" });
    const onOpenMarkdownLink = vi.fn();
    render(
      <MarkdownContent tab={tab} content={tab.content} onOpenMarkdownLink={onOpenMarkdownLink} />,
    );
    const link = screen.getByText("click me");
    expect(link.tagName).toBe("BUTTON");
    link.click();
    expect(onOpenMarkdownLink).toHaveBeenCalledWith("https://example.com");
  });
});
