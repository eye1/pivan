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

  it("shows inline actions and active class when task is selected", () => {
    const { container } = renderBucket({ selectedTaskPath: "/ws/epics/E0001/T001" });
    expect(screen.getByText("📋 Checklist")).toBeDefined();
    expect(screen.getByText("🗺 Plan")).toBeDefined();
    expect(screen.getByText("🧭 Trace")).toBeDefined();
    expect(screen.getByText("📁 Reveal")).toBeDefined();
    expect(container.querySelector(".task-button")?.className).toContain("active");
  });

  it("does not show inline actions when not selected", () => {
    renderBucket({ selectedTaskPath: null });
    expect(screen.queryByText("📋 Checklist")).toBeNull();
  });

  it("opens task rows on click", () => {
    const { container } = renderBucket();
    const taskBtn = container.querySelector(".task-button")!;
    fireEvent.click(taskBtn);
    expect(mockOnOpenTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T001", slug: "test-task" }),
    );
  });

  it("opens selected task artifacts without opening the task row", () => {
    renderBucket({ selectedTaskPath: "/ws/epics/E0001/T001" });

    fireEvent.click(screen.getByText("📋 Checklist"));
    fireEvent.click(screen.getByText("🗺 Plan"));
    fireEvent.click(screen.getByText("🧭 Trace"));

    expect(mockOnOpenTaskArtifact).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ id: "T001" }),
      "checklist.md",
    );
    expect(mockOnOpenTaskArtifact).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: "T001" }),
      "plan.md",
    );
    expect(mockOnOpenTaskArtifact).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ id: "T001" }),
      "trace.md",
    );
    expect(mockOnOpenTask).not.toHaveBeenCalled();
  });

  it("reveals selected task paths from the inline action", () => {
    renderBucket({ selectedTaskPath: "/ws/epics/E0001/T001" });

    fireEvent.click(screen.getByText("📁 Reveal"));

    expect(mockOnRevealTask).toHaveBeenCalledWith("/ws/epics/E0001/T001");
    expect(mockOnOpenTask).not.toHaveBeenCalled();
  });

  it("shows fallback version and progress labels", () => {
    const { container } = renderBucket({
      tasks: [
        makeTaskSummary({
          id: "T003",
          slug: "fallback-task",
          path: "/ws/epics/E0001/T003",
          latestVersion: null,
          progressPercent: null,
          progressText: null,
        }),
      ],
    });

    expect(container.textContent).toContain("no version");
    expect(container.textContent).toContain("0%");
    expect(container.querySelector(".task-progress")?.getAttribute("aria-label")).toBe("0%");
  });

  it("opens context menu on right-click and copies then closes its command", () => {
    const { container } = renderBucket();
    const taskBtn = container.querySelector(".task-button")!;
    fireEvent.contextMenu(taskBtn);
    expect(screen.getByTestId("mock-context-menu")).toBeDefined();

    fireEvent.click(screen.getByTestId("mock-copy-btn"));

    expect(mockOnCopyTaskCommand).toHaveBeenCalledWith("/rh-task T001 in epic E0001");
    expect(screen.queryByTestId("mock-context-menu")).toBeNull();
  });
});
