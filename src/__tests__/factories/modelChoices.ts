import { expect, vi } from "vitest";
import { fireEvent, screen, within } from "@testing-library/react";
import type { createTestStore } from "./store";
import { modelChoices } from "../../features/session-interaction/adapters/modelChoices";
import { claudeCodeRequested, claudeCodeReceived } from "../../store/slices/uiPrefsSlice";

vi.mock("../../services/claudeCodeSubscription", () => ({
  getClaudeCodeSubscription: vi.fn(async () => ({
    enabled: false,
    revision: 0,
    presence: "present",
    reason: null,
  })),
  saveClaudeCodeSubscription: vi.fn(),
  recheckClaudeCodeSubscription: vi.fn(),
}));

export function expectEmptyPicker(dialog: HTMLElement) {
  const choose = within(dialog).getByRole("button", { name: "Choose model override" });
  expect(choose).toBeEnabled();
  fireEvent.click(choose);
  const picker = screen.getByRole("dialog", { name: "Choose Kanban Start Model" });
  expect(within(picker).getByText("No verified model choices available.")).toBeVisible();
  fireEvent.click(within(picker).getByRole("button", { name: "Cancel" }));
}

export function resetChoiceMocks() {
  vi.clearAllMocks();
  modelChoices.invalidate();
}

/** Isolate task/UI mutation stories from independently acknowledged native facts. */
export function seedModelContext(store: ReturnType<typeof createTestStore>) {
  store.dispatch(claudeCodeRequested({ requestId: "known-context", operation: "read" }));
  store.dispatch(
    claudeCodeReceived({
      requestId: "known-context",
      value: { enabled: false, revision: 0, presence: "present", reason: null },
    }),
  );
}
