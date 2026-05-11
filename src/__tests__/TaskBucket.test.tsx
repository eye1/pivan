import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TaskBucket } from "../components/TaskBucket";
import { makeTaskSummary } from "./factories";

// ---------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------

vi.mock("../utils", () => ({
  formatRhTaskCommand: vi.fn(
    (epicId: string, taskId: string) => `/rh-task ${taskId} in epic ${epicId}`,
  ),
}));

vi.mock("../components/TaskContextMenu", () => ({
  TaskContextMenu: ({
    command,
    onCopy,
    onClose,
  }: {
    command: string;
    onCopy: () => void;
    onClose: () => void;
  }) => (
    <div data-testid="mock-context-menu">
      <button
        data-testid="mock-copy-btn"
        onClick={() => {
          onCopy();
          onClose();
        }}
      >
        {command}
      </button>
    </div>
  ),
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const mockOnOpenTask = vi.fn();
const mockOnOpenTaskArtifact = vi.fn();
const mockOnRevealTask = vi.fn();
const mockOnCopyTaskCommand = vi.fn();

function renderBucket(overrides: Record<string, unknown> = {}) {
  return render(
    <TaskBucket
      title="Active"
      tasks={[
        makeTaskSummary({ id: "T001", slug: "test-task", path: "/ws/epics/E0001/T001" }),
        makeTaskSummary({ id: "T002", slug: "other-task", path: "/ws/epics/E0001/T002" }),
      ]}
      epicId="E0001"
      selectedTaskPath={null}
      onOpenTask={mockOnOpenTask}
      onOpenTaskArtifact={mockOnOpenTaskArtifact}
      onRevealTask={mockOnRevealTask}
      onCopyTaskCommand={mockOnCopyTaskCommand}
      {...overrides}
    />,
  );
}

// ---------------------------------------------------------------------------
// TaskBucket
// ---------------------------------------------------------------------------

describe("TaskBucket", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns null when tasks array is empty", () => {
    const { container } = render(
      <TaskBucket
        title="Active"
        tasks={[]}
        epicId="E0001"
        selectedTaskPath={null}
        onOpenTask={mockOnOpenTask}
        onOpenTaskArtifact={mockOnOpenTaskArtifact}
        onRevealTask={mockOnRevealTask}
        onCopyTaskCommand={mockOnCopyTaskCommand}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("renders bucket title", () => {
    const { container } = renderBucket();
    expect(container.querySelector(".task-bucket-label")?.textContent).toBe("Active");
  });

  it("renders task IDs and slugs", () => {
    const { container } = renderBucket();
    expect(container.textContent).toContain("T001");
    expect(container.textContent).toContain("T002");
    expect(container.textContent).toContain("test-task");
    expect(container.textContent).toContain("other-task");
  });

  it("shows lock indicator when task is locked", () => {
    const { container } = renderBucket({
      tasks: [
        makeTaskSummary({
          id: "T001",
          slug: "locked-task",
          path: "/ws/epics/E0001/T001",
          lock: { owner: "alice", started: "2026-01-01T00:00:00Z" },
        }),
      ],
    });
    const lockIcon = container.querySelector(".task-lock-indicator");
    expect(lockIcon).toBeDefined();
    expect(lockIcon?.textContent).toContain("🔒");
    expect(lockIcon?.getAttribute("aria-label")).toContain("Locked by alice");
  });

  it("shows progress bar for each task", () => {
    const { container } = renderBucket();
    const progressBars = container.querySelectorAll(".task-progress");
    expect(progressBars.length).toBeGreaterThanOrEqual(2);
  });

  it("shows inline actions when task is selected", () => {
    renderBucket({ selectedTaskPath: "/ws/epics/E0001/T001" });
    expect(screen.getByText("📋 Checklist")).toBeDefined();
    expect(screen.getByText("🗺 Plan")).toBeDefined();
    expect(screen.getByText("🧭 Trace")).toBeDefined();
    expect(screen.getByText("📁 Reveal")).toBeDefined();
  });

  it("does not show inline actions when not selected", () => {
    renderBucket({ selectedTaskPath: null });
    expect(screen.queryByText("📋 Checklist")).toBeNull();
  });

  it("opens context menu on right-click", () => {
    const { container } = renderBucket();
    const taskBtn = container.querySelector(".task-button")!;
    fireEvent.contextMenu(taskBtn);
    expect(screen.getByTestId("mock-context-menu")).toBeDefined();
  });
});
