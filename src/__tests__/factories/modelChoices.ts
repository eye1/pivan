import { vi } from "vitest";
import type { createTestStore } from "./store";
import { modelChoices } from "../../features/session-interaction/adapters/modelChoices";
import { claudeCodeRequested, claudeCodeReceived } from "../../store/slices/uiPrefsSlice";

vi.mock("../../services/claudeCodeSubscription", () => ({
  getClaudeCodeSubscription: vi.fn(async () => ({
    enabled: false,
    webSearch: false,
    revision: 0,
    presence: "present",
    reason: null,
  })),
  saveClaudeCodeSubscription: vi.fn(),
  recheckClaudeCodeSubscription: vi.fn(),
}));

export function resetChoiceMocks() {
  vi.clearAllMocks();
  modelChoices.invalidate();
}

export function seedModelContext(store: ReturnType<typeof createTestStore>) {
  store.dispatch(claudeCodeRequested({ requestId: "known-context", operation: "read" }));
  store.dispatch(
    claudeCodeReceived({
      requestId: "known-context",
      value: { enabled: false, webSearch: false, revision: 0, presence: "present", reason: null },
    }),
  );
}
