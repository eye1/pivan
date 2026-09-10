import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { EpicTaskGroup } from "../components/EpicTaskGroup";
import { makeTaskSummary } from "./factories";
import type { EpicSummary } from "../types";

vi.mock("../sharedComponents", () => ({
  TaskProgressBar: ({ percent, progressText }: { percent?: number; progressText?: string }) => (
    <div data-testid="mock-progress-bar">{progressText ?? `${percent ?? 0}%`}</div>
  ),
  TaskStatusBadge: () => null,
}));

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

function makeEpic(overrides: Partial<EpicSummary> = {}): EpicSummary {
  return {
    id: "E0001",
    slug: "test-epic",
    path: "/ws/epics/E0001-test-epic",
    statusText: "In progress",
    tasks: [
      makeTaskSummary({
        id: "T0001",
        slug: "todo-task",
        statusText: "🔵 Proposed",
        path: "/ws/epics/E0001/T0001",
      }),
      makeTaskSummary({
        id: "T0002",
        slug: "active-task",
        statusText: "🟡 In progress",
        path: "/ws/epics/E0001/T0002",
      }),
      makeTaskSummary({
        id: "T0003",
        slug: "done-task",
        statusText: "✅ Done",
        path: "/ws/epics/E0001/T0003",
      }),
    ],
    ...overrides,
  };
}

const mockOnToggleEpic = vi.fn();
const mockOnRevealEpic = vi.fn();
const mockOnOpenFile = vi.fn().mockResolvedValue(undefined);

function renderGroup(overrides: Partial<Parameters<typeof EpicTaskGroup>[0]> = {}) {
  return render(
    <EpicTaskGroup
      title="Initiatives"
      epics={[makeEpic()]}
      selectedEpicId={null}
      onToggleEpic={mockOnToggleEpic}
      onRevealEpic={mockOnRevealEpic}
      onOpenFile={mockOnOpenFile}
      {...overrides}
    />,
  );
}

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

  it("shows aggregate task count per epic", () => {
    renderGroup();
    expect(screen.getAllByText("3 tasks").length).toBeGreaterThanOrEqual(1);
  });

  it("shows only epic-level inline actions when expanded", () => {
    renderGroup({ selectedEpicId: "E0001" });

    expect(screen.getByText("📘 epic.md")).toBeDefined();
    expect(screen.getByText("🗂 INDEX.md")).toBeDefined();
    expect(screen.getByText("📁 Reveal")).toBeDefined();
    expect(screen.queryByText("Active")).toBeNull();
    expect(screen.queryByText("Todo")).toBeNull();
    expect(screen.queryByText("Done")).toBeNull();
    expect(screen.queryByText(/T0001/)).toBeNull();
    expect(screen.queryByText(/Checklist/)).toBeNull();
    expect(screen.queryByText(/Trace/)).toBeNull();
  });

  it("opens notes in the editable editor without changing adjacent actions", () => {
    renderGroup({ selectedEpicId: "E0001" });
    screen.getByRole("button", { name: "📝 notes.md" }).click();
    expect(mockOnOpenFile).toHaveBeenLastCalledWith(
      "/ws/epics/E0001-test-epic/notes.md",
      "project",
    );
    screen.getByText("📘 epic.md").click();
    expect(mockOnOpenFile).toHaveBeenLastCalledWith(
      "/ws/epics/E0001-test-epic/epic.md",
      "task-artifact",
    );
    screen.getByText("🗂 INDEX.md").click();
    expect(mockOnOpenFile).toHaveBeenLastCalledWith(
      "/ws/epics/E0001-test-epic/INDEX.md",
      "task-artifact",
    );
    screen.getByText("📁 Reveal").click();
    expect(mockOnRevealEpic).toHaveBeenCalledWith("/ws/epics/E0001-test-epic");
  });

  it("does not show inline actions when epic not selected", () => {
    renderGroup({ selectedEpicId: null });
    expect(screen.queryByText("📘 epic.md")).toBeNull();
  });

  it("shows done count summary for ongoing epics", () => {
    const ongoingEpic = makeEpic({ id: "E0005", statusText: "🔵 Active — ongoing" });
    renderGroup({ selectedEpicId: "E0005", epics: [ongoingEpic] });

    expect(screen.queryByTestId("mock-progress-bar")).toBeNull();
    const summary = screen.getByText(/done/);
    expect(summary).toBeDefined();
    expect(summary.textContent).toMatch(/\d+ done/);
  });

  it("shows progress bar for completed epics", () => {
    const doneEpic = makeEpic({
      id: "E0002",
      statusText: "✅ Done",
      tasks: [
        makeTaskSummary({ id: "T0001", statusText: "✅ Done", path: "/ws/epics/E0002/T0001" }),
      ],
    });
    renderGroup({ selectedEpicId: "E0002", epics: [doneEpic] });
    expect(screen.getByTestId("mock-progress-bar")).toBeDefined();
  });

  it("calls onToggleEpic when epic button clicked", () => {
    renderGroup();
    const btn = screen.getByText("E0001").closest("button")!;
    btn.click();
    expect(mockOnToggleEpic).toHaveBeenCalledWith("E0001");
  });
});
