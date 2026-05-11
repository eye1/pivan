import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { EpicTaskGroup } from "../components/EpicTaskGroup";
import { makeTaskSummary } from "./factories";
import type { EpicSummary, TaskSummary } from "../types";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../components/TaskBucket", () => ({
  TaskBucket: ({ title, tasks }: { title: string; tasks: TaskSummary[] }) =>
    tasks.length > 0 ? (
      <div data-testid={`bucket-${title}`}>
        {title}: {tasks.map((t) => t.id).join(", ")}
      </div>
    ) : null,
}));

vi.mock("../sharedComponents", () => ({
  TaskProgressBar: ({ percent, progressText }: { percent?: number; progressText?: string }) => (
    <div data-testid="mock-progress-bar">{progressText ?? `${percent ?? 0}%`}</div>
  ),
  TaskStatusBadge: () => null,
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeEpic(overrides: Partial<EpicSummary> = {}): EpicSummary {
  return {
    id: "E0001",
    slug: "test-epic",
    path: "/ws/epics/E0001-test-epic",
    statusText: "In progress",
    tasks: [
      makeTaskSummary({
        id: "T001",
        slug: "todo-task",
        statusText: "🔵 Proposed",
        path: "/ws/epics/E0001/T001",
      }),
      makeTaskSummary({
        id: "T002",
        slug: "active-task",
        statusText: "🟡 In progress",
        path: "/ws/epics/E0001/T002",
      }),
      makeTaskSummary({
        id: "T003",
        slug: "done-task",
        statusText: "✅ Done",
        path: "/ws/epics/E0001/T003",
      }),
    ],
    ...overrides,
  };
}

const mockOnToggleEpic = vi.fn();
const mockOnOpenTask = vi.fn();
const mockOnOpenTaskArtifact = vi.fn();
const mockOnRevealTask = vi.fn();
const mockOnRevealEpic = vi.fn();
const mockOnOpenFile = vi.fn().mockResolvedValue(undefined);
const mockOnCopyTaskCommand = vi.fn();

function renderGroup(overrides: Partial<Parameters<typeof EpicTaskGroup>[0]> = {}) {
  return render(
    <EpicTaskGroup
      title="Initiatives"
      epics={[makeEpic()]}
      selectedEpicId={null}
      selectedTaskPath={null}
      hideCompletedTasks={false}
      onToggleEpic={mockOnToggleEpic}
      onOpenTask={mockOnOpenTask}
      onOpenTaskArtifact={mockOnOpenTaskArtifact}
      onRevealTask={mockOnRevealTask}
      onRevealEpic={mockOnRevealEpic}
      onOpenFile={mockOnOpenFile}
      onCopyTaskCommand={mockOnCopyTaskCommand}
      {...overrides}
    />,
  );
}

// ---------------------------------------------------------------------------
// EpicTaskGroup
// ---------------------------------------------------------------------------

describe("EpicTaskGroup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when epics array is empty", () => {
    const { container } = renderGroup({ epics: [] });
    expect(container.firstChild).toBeNull();
  });

  it("renders section title", () => {
    renderGroup();
    expect(screen.getByText("Initiatives")).toBeDefined();
  });

  it("shows epic IDs and slugs", () => {
    renderGroup();
    expect(screen.getAllByText("E0001").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("test-epic")).toBeDefined();
  });

  it("shows chevron ▸ when not selected", () => {
    renderGroup({ selectedEpicId: null });
    expect(screen.getAllByText("▸").length).toBeGreaterThanOrEqual(1);
    expect(screen.queryByText("▾")).toBeNull();
  });

  it("shows chevron ▾ when selected", () => {
    renderGroup({ selectedEpicId: "E0001" });
    expect(screen.getByText("▾")).toBeDefined();
  });

  it("shows task count per epic", () => {
    renderGroup();
    expect(screen.getAllByText("3 tasks").length).toBeGreaterThanOrEqual(1);
  });

  it("shows Todo, Active, Done buckets when expanded", () => {
    renderGroup({ selectedEpicId: "E0001" });
    expect(screen.getByTestId("bucket-Todo")).toBeDefined();
    expect(screen.getByTestId("bucket-Active")).toBeDefined();
    // Done bucket renders T003
    expect(screen.getByText(/T003/)).toBeDefined();
  });

  it("hides Done bucket when hideCompletedTasks is true", () => {
    renderGroup({ selectedEpicId: "E0001", hideCompletedTasks: true });
    expect(screen.getByTestId("bucket-Todo")).toBeDefined();
    expect(screen.getByTestId("bucket-Active")).toBeDefined();
    expect(screen.queryByTestId("bucket-Done")).toBeNull();
  });

  it("shows done count summary for ongoing epics", () => {
    // Ongoing epics have "Active — ongoing" status
    const ongoingEpic = makeEpic({ id: "E0005", statusText: "🔵 Active — ongoing" });
    renderGroup({ selectedEpicId: "E0005", epics: [ongoingEpic] });
    // Should show "1 done · 1 active · 1 proposed" format
    expect(screen.queryByTestId("mock-progress-bar")).toBeNull();
    const summary = screen.getByText(/done/);
    expect(summary).toBeDefined();
    expect(summary.textContent).toMatch(/\d+ done/);
  });

  it("shows progress bar for completed epics", () => {
    const doneEpic = makeEpic({
      id: "E0002",
      statusText: "✅ Done",
      tasks: [makeTaskSummary({ id: "T001", statusText: "✅ Done", path: "/ws/epics/E0002/T001" })],
    });
    renderGroup({ selectedEpicId: "E0002", epics: [doneEpic] });
    expect(screen.getByTestId("mock-progress-bar")).toBeDefined();
  });

  it("shows inline actions when epic is selected", () => {
    renderGroup({ selectedEpicId: "E0001" });
    expect(screen.getByText("📘 epic.md")).toBeDefined();
    expect(screen.getByText("🗂 INDEX.md")).toBeDefined();
    expect(screen.getByText("📁 Reveal")).toBeDefined();
  });

  it("does not show inline actions when epic not selected", () => {
    renderGroup({ selectedEpicId: null });
    expect(screen.queryByText("📘 epic.md")).toBeNull();
  });

  it("calls onToggleEpic when epic button clicked", () => {
    renderGroup();
    const btn = screen.getByText("E0001").closest("button")!;
    btn.click();
    expect(mockOnToggleEpic).toHaveBeenCalledWith("E0001");
  });
});
