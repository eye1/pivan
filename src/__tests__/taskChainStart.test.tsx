import { beforeEach, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { StartTaskConfirmationDialog } from "../features/kanban/ui/KanbanStartTaskDialog";
import { approveTaskChain, taskChainSnapshot } from "../services/taskStart";
import { revokeTaskSuccessor } from "../services/taskSuccessor";
import { renderWithProviders } from "./test-utils";
import { makeTaskSummary, makeKanbanMetadata } from "./factories/index";
vi.mock("../services/taskStart", () => ({ approveTaskChain: vi.fn(), taskChainSnapshot: vi.fn() }));
vi.mock("../services/taskSuccessor", () => ({ revokeTaskSuccessor: vi.fn() }));
const chain = [
  {
    taskPath: "/ws/epics/E0005-test/T0001-first",
    identity: "1:2",
    successor: "/ws/epics/E0005-test/T0002-next",
  },
  { taskPath: "/ws/epics/E0005-test/T0002-next", identity: "1:3", successor: null },
];
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(taskChainSnapshot).mockResolvedValue(chain);
  vi.mocked(approveTaskChain).mockResolvedValue({ status: "authorized" });
  vi.mocked(revokeTaskSuccessor).mockResolvedValue({ status: "revoked" });
});
function render() {
  const onStart = vi.fn();
  renderWithProviders(
    <StartTaskConfirmationDialog
      task={makeTaskSummary({
        path: chain[0].taskPath,
        kanban: makeKanbanMetadata({ successor: "epics/E0005-test/T0002-next" }),
      })}
      saving={false}
      error={null}
      onCancel={vi.fn()}
      onStart={onStart}
    />,
  );
  return onStart;
}
it("shows the complete snapshot and approves it once before ordinary Start", async () => {
  const start = render();
  await screen.findByText("T0002-next");
  fireEvent.click(screen.getByRole("button", { name: "Start task" }));
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
  expect(approveTaskChain).toHaveBeenCalledExactlyOnceWith(chain);
  expect(revokeTaskSuccessor).not.toHaveBeenCalled();
});
it("task-only revokes pending continuation without approving descendants", async () => {
  const start = render();
  await screen.findByText("T0002-next");
  fireEvent.click(screen.getByRole("radio", { name: /Start this task only/ }));
  fireEvent.click(screen.getByRole("button", { name: "Start task" }));
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
  expect(revokeTaskSuccessor).toHaveBeenCalledExactlyOnceWith(chain[0].taskPath);
  expect(approveTaskChain).not.toHaveBeenCalled();
});
it("failed task-only revocation cannot start", async () => {
  vi.mocked(revokeTaskSuccessor).mockRejectedValue(new Error("Revocation unavailable"));
  const start = render();
  await screen.findByText("T0002-next");
  fireEvent.click(screen.getByRole("radio", { name: /Start this task only/ }));
  fireEvent.click(screen.getByRole("button", { name: "Start task" }));
  await screen.findByText(/Revocation unavailable/);
  expect(start).not.toHaveBeenCalled();
  expect(approveTaskChain).not.toHaveBeenCalled();
});
it("a stale chain cannot start through an old approval snapshot", async () => {
  vi.mocked(approveTaskChain).mockRejectedValue(new Error("Declared chain changed"));
  const start = render();
  await screen.findByText("T0002-next");
  fireEvent.click(screen.getByRole("button", { name: "Start task" }));
  await screen.findByText(/Declared chain changed/);
  expect(start).not.toHaveBeenCalled();
});
it("invalid chain still permits an explicit task-only start", async () => {
  vi.mocked(taskChainSnapshot).mockRejectedValue(new Error("Declared successor cycle"));
  const start = render();
  await screen.findByText(/Declared successor cycle/);
  fireEvent.click(screen.getByRole("radio", { name: /Start this task only/ }));
  fireEvent.click(screen.getByRole("button", { name: "Start task" }));
  await waitFor(() => expect(start).toHaveBeenCalledOnce());
  expect(approveTaskChain).not.toHaveBeenCalled();
});
