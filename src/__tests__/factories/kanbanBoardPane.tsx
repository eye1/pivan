import { useState } from "react";
import { screen, within, fireEvent } from "@testing-library/react";
import { vi } from "vitest";
import { KanbanBoardPane } from "../../features/kanban/ui/KanbanBoardPane";
import { renderWithProviders } from "../test-utils";
import type { createTestStore } from "./store";

export const onOpenTask = vi.fn();
export const onOpenArtifact = vi.fn();

type BoardProps = Parameters<typeof KanbanBoardPane>[0];

export function Board(props: Pick<BoardProps, "workspace"> & Partial<BoardProps>) {
  return (
    <KanbanBoardPane
      selectedTaskPath={null}
      onOpenTask={onOpenTask}
      onOpenArtifact={onOpenArtifact}
      {...props}
    />
  );
}

export function taskCard(task: { slug: string }) {
  return within(screen.getByText(task.slug).closest("article")!);
}

export function openDetails(card: ReturnType<typeof within>) {
  fireEvent.click(card.getByRole("button", { name: "Details" }));
  return within(screen.getByLabelText("Kanban task detail"));
}

export type TestFilterToolbarState = {
  filtersCollapsed: boolean;
  toggleFilters: () => void;
} | null;

export function renderBoardWithEditorToolbar(
  props: Parameters<typeof Board>[0],
  store?: ReturnType<typeof createTestStore>,
) {
  function BoardWithEditorToolbar() {
    const [filterToolbarState, setFilterToolbarState] = useState<TestFilterToolbarState>(null);
    return (
      <>
        <button
          type="button"
          aria-label="Filters"
          aria-expanded={filterToolbarState ? !filterToolbarState.filtersCollapsed : false}
          aria-controls="kanban-filter-panel"
          onClick={() => filterToolbarState?.toggleFilters()}
        >
          Filters
        </button>
        <Board {...props} onFilterToolbarStateChange={setFilterToolbarState} />
      </>
    );
  }

  return renderWithProviders(<BoardWithEditorToolbar />, { store });
}

export function renderWorkspace(workspace: BoardProps["workspace"]) {
  return renderWithProviders(<Board workspace={workspace} />);
}
