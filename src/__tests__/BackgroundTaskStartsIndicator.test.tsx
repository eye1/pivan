import { act, fireEvent, screen, within } from "@testing-library/react";
import { expect, it } from "vitest";
import { BackgroundTaskStartsIndicator } from "../features/kanban/ui/BackgroundTaskStartsIndicator";
import { backgroundTaskJobActions } from "../features/kanban/state/backgroundTaskJobsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makeWorkspaceSummary, renderWithProviders } from "./test-utils";

it("lists just the current workspace’s starts in order with passive keyboard details", () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
  renderWithProviders(<BackgroundTaskStartsIndicator />, { store });
  expect(screen.queryByRole("status")).not.toBeInTheDocument();

  act(() => {
    store.dispatch(
      backgroundTaskJobActions.added({
        id: "1",
        workspaceRoot: "/ws",
        kind: "repair",
        label: "Creating CI repair · owner/repo",
        startedAt: 1,
      }),
    );
    store.dispatch(
      backgroundTaskJobActions.added({
        id: "2",
        workspaceRoot: "/elsewhere",
        kind: "start",
        label: "Starting T0310",
        startedAt: 2,
      }),
    );
    store.dispatch(
      backgroundTaskJobActions.added({
        id: "3",
        workspaceRoot: "/ws",
        kind: "start",
        label: "Starting T0207",
        startedAt: 3,
      }),
    );
  });
  const status = screen.getByRole("status", { name: "2 background task starts" });
  expect(status).toHaveTextContent("2");
  fireEvent.click(status);
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  act(() => status.focus());
  const tooltip = screen.getByRole("tooltip");
  expect(
    Array.from(tooltip.querySelectorAll(".status-details-line"), (line) => line.textContent),
  ).toEqual(["Creating CI repair · owner/repo", "Starting T0207"]);
  expect(within(tooltip).queryByRole("button")).not.toBeInTheDocument();
  fireEvent.keyDown(status, { key: "Escape" });
  expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

  act(() => store.dispatch(backgroundTaskJobActions.removed("1")));
  expect(screen.getByRole("status", { name: "1 background task start" })).toHaveTextContent("1");
  act(() => store.dispatch(backgroundTaskJobActions.removed("3")));
  expect(screen.queryByRole("status")).not.toBeInTheDocument();
  act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/elsewhere" }))));
  expect(
    screen.getByRole("status", { name: "1 background task start" }),
  ).toHaveAccessibleDescription("Starting T0310");
});
