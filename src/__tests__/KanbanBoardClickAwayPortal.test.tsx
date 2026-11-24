import { fireEvent, screen } from "@testing-library/react";
import { createPortal } from "react-dom";
import { expect, it, vi } from "vitest";
import { KanbanBoardPane } from "../features/kanban/ui/KanbanBoardPane";
import { makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import { renderWithProviders } from "./test-utils";

const portalAction = vi.fn();

// A portaled child still bubbles through the board's React ancestry, but its DOM
// is not part of the board. Keep the actual rail while exercising that boundary.
vi.mock("../features/kanban/ui/KanbanDetailRail", async (importOriginal) => {
  const original = await importOriginal<typeof import("../features/kanban/ui/KanbanDetailRail")>();
  return {
    KanbanDetailRail: (props: Parameters<typeof original.KanbanDetailRail>[0]) => (
      <>
        <original.KanbanDetailRail {...props} />
        {createPortal(
          <div role="dialog" aria-label="Detail action fixture">
            <button onClick={portalAction}>Dialog action</button>
          </div>,
          document.body,
        )}
      </>
    ),
  };
});

it("keeps Details and its React-portaled dialog usable without treating it as board click-away", () => {
  const workspace = makePivanWorkspaceWithTasks([makeTaskSummary()]);
  renderWithProviders(
    <KanbanBoardPane
      workspace={workspace}
      selectedTaskPath={null}
      onOpenTask={vi.fn()}
      onOpenArtifact={vi.fn()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  fireEvent.click(screen.getByRole("button", { name: "Dialog action" }));
  expect(portalAction).toHaveBeenCalledOnce();
  expect(screen.getByLabelText("Kanban task detail")).toBeDefined();
  expect(screen.getByRole("dialog", { name: "Detail action fixture" })).toBeDefined();
  fireEvent.click(screen.getByLabelText("Kanban lanes"));
  expect(screen.queryByLabelText("Kanban task detail")).toBeNull();
  expect(screen.queryByRole("dialog", { name: "Detail action fixture" })).toBeNull();
});
