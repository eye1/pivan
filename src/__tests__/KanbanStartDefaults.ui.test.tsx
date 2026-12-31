import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StartTaskConfirmationDialog } from "../features/kanban/ui/KanbanStartTaskDialog";
import { aiSessionDefaultChanged } from "../store/slices/uiPrefsSlice";
import { createTestStore, makeTaskSummary, renderWithProviders } from "./test-utils";

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: vi.fn(() => new Promise(() => {})),
}));

it("names only the Implementation defaults without submitting them as overrides", () => {
  const store = createTestStore();
  store.dispatch(
    aiSessionDefaultChanged({
      role: "planner",
      field: "model",
      value: { provider: "fixture", id: "planner" },
    }),
  );
  store.dispatch(aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "low" }));
  const onStart = vi.fn();
  renderWithProviders(
    <StartTaskConfirmationDialog task={makeTaskSummary()} onCancel={vi.fn()} onStart={onStart} />,
    { store },
  );
  const model = () => screen.getByRole("button", { name: /Choose model override/ });
  const thinking = () => screen.getByRole("button", { name: /Choose thinking override/ });
  expect(model()).toHaveTextContent("Default: Pi chooses");
  expect(thinking()).toHaveTextContent("Default: Pi chooses");
  act(() => {
    store.dispatch(
      aiSessionDefaultChanged({
        role: "implementation",
        field: "model",
        value: { provider: "fixture", id: "implementer" },
      }),
    );
    store.dispatch(
      aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "high" }),
    );
  });
  expect(model()).toHaveTextContent("Default: fixture/implementer");
  expect(thinking()).toHaveTextContent("Default: high");
  fireEvent.submit(screen.getByRole("form"));
  expect(onStart).toHaveBeenCalledExactlyOnceWith(undefined, undefined, { stayInKanban: false });
});
