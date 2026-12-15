import { screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { deriveKanbanCards } from "../features/kanban/model/kanbanBoard";
import { KanbanCardView } from "../features/kanban/ui/KanbanCardView";
import type { TaskSummary } from "../types";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories";
import { renderWithProviders } from "./test-utils";

function renderCard(lock: TaskSummary["lock"]) {
  const card = deriveKanbanCards(makePivanWorkspaceWithTasks([makeTaskSummary({ lock })]).epics)[0];
  renderWithProviders(<KanbanCardView card={card} selected={false} onShowDetails={vi.fn()} />);
}

it("names the assignee accessibly without claiming a live worker", () => {
  renderCard({ owner: "fixture", started: "2026-09-07T00:00:00Z" });
  const indicator = screen.getByRole("img", { name: "Assigned to fixture" });
  expect(indicator.getAttribute("title")).toBe("Assigned to fixture; see Details.");
  expect(screen.queryByLabelText(/locked/i)).toBeNull();
});

it("shows no assignment indicator when none is recorded", () => {
  renderCard(null);
  expect(screen.queryByRole("img", { name: /^Assigned to/ })).toBeNull();
});
