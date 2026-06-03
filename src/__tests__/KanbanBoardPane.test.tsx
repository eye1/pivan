import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { KanbanBoardPane } from "../components/KanbanBoardPane";
import { makeTaskSummary, makeWorkspaceSummary } from "./factories";

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

const onOpenTask = vi.fn();
const onOpenArtifact = vi.fn();

function renderBoard() {
  const workspace = makeWorkspaceSummary({
    epics: [
      {
        id: "E0007",
        slug: "repohub-gui",
        path: "/ws/epics/E0007-repohub-gui",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            id: "T140",
            slug: "projection-board",
            path: "/ws/epics/E0007/T140-projection-board",
            statusText: "🟡 In progress",
            progressPercent: 50,
            progressText: "50%",
          }),
          makeTaskSummary({
            id: "T141",
            slug: "metadata-parser",
            path: "/ws/epics/E0007/T141-metadata-parser",
            statusText: "🟡 Not started",
            progressPercent: 0,
            progressText: "0%",
          }),
        ],
      },
      {
        id: "E0008",
        slug: "other-epic",
        path: "/ws/epics/E0008-other-epic",
        statusText: "🟡 In progress",
        tasks: [
          makeTaskSummary({
            id: "T200",
            slug: "qa-task",
            path: "/ws/epics/E0008/T200-qa-task",
            statusText: "🟡 In progress",
            progressPercent: 75,
            progressText: "75%",
          }),
        ],
      },
    ],
  });
  return render(
    <KanbanBoardPane
      workspace={workspace}
      selectedTaskPath="/ws/epics/E0007/T140-projection-board"
      onOpenTask={onOpenTask}
      onOpenArtifact={onOpenArtifact}
    />,
  );
}

describe("KanbanBoardPane", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders the projection-only board and derived cards", () => {
    renderBoard();
    expect(screen.getByTestId("kanban-board-pane")).toBeDefined();
    expect(screen.getByText("Projection-only Kanban")).toBeDefined();
    expect(screen.getByText("projection-board")).toBeDefined();
    expect(screen.getByText("metadata-parser")).toBeDefined();
    expect(screen.getByText("qa-task")).toBeDefined();
  });

  it("filters cards by search", () => {
    renderBoard();
    fireEvent.change(screen.getByLabelText("Search Kanban cards"), {
      target: { value: "metadata" },
    });
    expect(screen.getByText("metadata-parser")).toBeDefined();
    expect(screen.queryByText("projection-board")).toBeNull();
  });

  it("filters cards by epic", () => {
    renderBoard();
    fireEvent.change(screen.getByLabelText("Filter by epic"), { target: { value: "E0008" } });
    expect(screen.getByText("qa-task")).toBeDefined();
    expect(screen.queryByText("projection-board")).toBeNull();
  });

  it("opens cockpit and artifacts via card actions", () => {
    renderBoard();
    fireEvent.click(screen.getByText("projection-board"));
    expect(onOpenTask).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T140", slug: "projection-board" }),
    );

    const projectionCard = screen.getByText("projection-board").closest("article")!;
    fireEvent.click(within(projectionCard).getByText("Checklist"));
    expect(onOpenArtifact).toHaveBeenCalledWith(
      expect.objectContaining({ id: "T140" }),
      "checklist.md",
    );
  });

  it("renders an empty state when workspace is unavailable", () => {
    render(
      <KanbanBoardPane
        workspace={null}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
    );
    expect(screen.getByText("Workspace unavailable")).toBeDefined();
  });
});
