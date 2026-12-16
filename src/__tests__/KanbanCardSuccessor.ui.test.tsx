import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { KanbanCardView } from "../features/kanban/ui/KanbanCardView";
import { makeKanbanMetadata, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { renderWithProviders } from "./test-utils";

function renderCard(successor?: string) {
  const task = makeTaskSummary({ kanban: makeKanbanMetadata({ successor }) });
  const card = deriveKanbanCards(makePivanWorkspaceWithTasks([task]).epics)[0];
  renderWithProviders(<KanbanCardView card={card} selected={false} onShowDetails={vi.fn()} />);
}

it.each([
  ["same epic", "epics/E0005-pivan/T2276-next", "Chained: next T2276"],
  ["cross epic", "epics/E0006-other/T1234-next", "Chained: next T1234"],
  ["unparsable", "not-a-task", "Chained task"],
])("shows the successor indicator for %s", (_case, successor, label) => {
  renderCard(successor);
  expect(screen.getByRole("img", { name: label }).getAttribute("title")).toBe(label);
});

it("does not show an indicator without a successor", () => {
  renderCard();
  expect(screen.queryByRole("img", { name: /chained/i })).toBeNull();
});
