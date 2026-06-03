import { describe, expect, it, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { KanbanBoardPane } from "../components/KanbanBoardPane";
import { makeTaskSummary, makeWorkspaceSummary } from "./factories";
import type { KanbanMetadata } from "../types";

vi.mock("../services/workspace", () => ({
  readWorkspaceAssetDataUrl: vi.fn(() => Promise.resolve("data:image/png;base64,abc")),
}));

const onOpenTask = vi.fn();
const onOpenArtifact = vi.fn();

function kanbanMetadata(overrides: Partial<KanbanMetadata> = {}): KanbanMetadata {
  return {
    modeType: "Hybrid",
    autonomyLevel: "A2",
    ownerSession: "agent",
    lastUpdated: "2026-06-03 19:50",
    currentLane: "Review/PR",
    substate: "Needs operator",
    returnCount: 0,
    targetReturnLane: null,
    repos: ["repohub-gui"],
    baseBranch: "origin/main",
    featureBranch: "e0007-test",
    pr: "#1",
    deployTarget: "none",
    guardrails: [
      { label: "Tests passed", checked: true },
      { label: "Smoke passed", checked: false },
    ],
    handoffNextAction: "Review explicit metadata.",
    handoffResumePrompt: null,
    handoffEvidence: null,
    transitions: [],
    warnings: [],
    ...overrides,
  };
}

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
    expect(screen.getByText("Kanban board")).toBeDefined();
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

  it("renders explicit kanban metadata when present", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        {
          id: "E0007",
          slug: "repohub-gui",
          path: "/ws/epics/E0007-repohub-gui",
          statusText: "🟡 In progress",
          tasks: [
            makeTaskSummary({
              id: "T141",
              slug: "metadata-parser",
              path: "/ws/epics/E0007/T141-metadata-parser",
              statusText: "🟡 In progress",
              progressPercent: 20,
              kanban: kanbanMetadata(),
            }),
          ],
        },
      ],
    });

    render(
      <KanbanBoardPane
        workspace={workspace}
        selectedTaskPath={null}
        onOpenTask={onOpenTask}
        onOpenArtifact={onOpenArtifact}
      />,
    );

    const card = screen.getByText("metadata-parser").closest("article")!;
    expect(within(card).getByText("kanban.md")).toBeDefined();
    expect(within(card).getByText("Hybrid")).toBeDefined();
    expect(within(card).getByText("A2")).toBeDefined();
    expect(within(card).getByText("Needs operator")).toBeDefined();
    expect(within(card).getByText("Guardrails 1/2")).toBeDefined();
    expect(within(card).getByText("Lane: Review/PR")).toBeDefined();
    expect(within(card).getByText("Task status: 🟡 In progress")).toBeDefined();
    expect(within(card).getByText("Repo: repohub-gui")).toBeDefined();
    expect(within(card).getByText("e0007-test · #1")).toBeDefined();
    expect(within(card).getByText("Review explicit metadata.")).toBeDefined();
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
