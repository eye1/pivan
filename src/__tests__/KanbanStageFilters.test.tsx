import { afterEach, describe, expect, it, vi } from "vitest";
import { screen, within } from "@testing-library/react";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { renderWithProviders } from "./test-utils";
import {
  makeKanbanMetadata,
  makePivanWorkspaceWithTasks,
  makeTaskSummary,
} from "./factories/index";

vi.mock("../services/git", () => ({ listAllGitChanges: vi.fn(async () => []) }));
afterEach(() => localStorage.clear());

describe("compatible rendered stage filters", () => {
  it.each([{ selectedLaneIds: ["integrate"] }, { selectedLaneIds: ["integrate", "review-pr"] }])(
    "restores %j as one Delivery column across remount",
    ({ selectedLaneIds }) => {
      localStorage.setItem("pivan.kanban-filters", JSON.stringify({ selectedLaneIds }));
      const workspace = makePivanWorkspaceWithTasks(
        (["Integrate", "Review/PR", "Coding"] as const).map((lane, index) =>
          makeTaskSummary({
            id: `T${2000 + index}`,
            slug: `stage-fixture-${index}`,
            statusText: "🟡 In progress",
            kanban: makeKanbanMetadata({ currentLane: lane }),
          }),
        ),
      );
      const render = () =>
        renderWithProviders(
          <KanbanBoardPane
            workspace={workspace}
            selectedTaskPath={null}
            onOpenTask={vi.fn()}
            onOpenArtifact={vi.fn()}
          />,
        );
      const first = render();
      const assertDelivery = () => {
        expect(screen.getAllByRole("region", { name: / lane$/ })).toHaveLength(1);
        const delivery = screen.getByLabelText("Delivery lane");
        expect(within(delivery).getAllByTestId("kanban-card")).toHaveLength(2);
        expect(within(delivery).getByText("T2000")).toBeDefined();
        expect(within(delivery).getByText("T2001")).toBeDefined();
        expect(screen.queryByText("T2002")).toBeNull();
        expect(screen.queryByLabelText("Integrate lane")).toBeNull();
      };
      assertDelivery();
      first.unmount();
      render();
      assertDelivery();
    },
  );
});
