import { act, renderHook, waitFor } from "@testing-library/react";
import { Provider } from "react-redux";
import { beforeEach, expect, it, vi } from "vitest";
import { useModelChoices } from "../features/session-interaction/hooks/useModelChoices";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { getClaudeCodeSubscription } from "../services/claudeCodeSubscription";
import { piRpcGetAvailableModelsSnapshot } from "../services/piRpc";
import { createTestStore } from "./factories/store";
import { claudeCodeRequested, claudeCodeReceived } from "../store/slices/uiPrefsSlice";
vi.mock("../services/piRpc", () => ({ piRpcGetAvailableModelsSnapshot: vi.fn() }));
vi.mock("../services/claudeCodeSubscription", () => ({ getClaudeCodeSubscription: vi.fn() }));
beforeEach(() => {
  modelChoices.invalidate();
  vi.mocked(getClaudeCodeSubscription).mockReset();
  vi.mocked(piRpcGetAvailableModelsSnapshot)
    .mockReset()
    .mockImplementation(async (request) => ({
      models:
        request?.source === "claude-code" && !request.cancel
          ? [{ provider: "claude-code", id: "same" }]
          : [],
    }));
});
it("reads the canonical saved setting once when two consumers open before Settings, then fences a confirmed toggle", async () => {
  const store = createTestStore();
  vi.mocked(getClaudeCodeSubscription).mockResolvedValue({
    enabled: true,
    webSearch: false,
    revision: 7,
    presence: "present",
    reason: null,
  });
  const { result } = renderHook(() => [useModelChoices(), useModelChoices()], {
    wrapper: ({ children }) => (
      <Provider stabilityCheck="always" store={store}>
        {children}
      </Provider>
    ),
  });
  await waitFor(() =>
    expect(result.current[0].models).toEqual([{ provider: "claude-code", id: "same" }]),
  );
  expect(getClaudeCodeSubscription).toHaveBeenCalledTimes(1);
  expect(
    vi
      .mocked(piRpcGetAvailableModelsSnapshot)
      .mock.calls.filter(([request]) => request?.source === "claude-code" && !request.cancel),
  ).toHaveLength(1);
  act(() => {
    store.dispatch(claudeCodeRequested({ requestId: "toggle", operation: "save" }));
    store.dispatch(
      claudeCodeReceived({
        requestId: "toggle",
        value: { enabled: false, webSearch: false, revision: 8, presence: "present", reason: null },
      }),
    );
  });
  await waitFor(() => expect(result.current[0].loading).toBe(false));
  expect(result.current[0].models).toEqual([]);
});
it("reports an unknown setting without calling it Off or launching a Claude catalog retry", async () => {
  const store = createTestStore();
  vi.mocked(getClaudeCodeSubscription).mockRejectedValue(
    new Error("synthetic saved-setting failure"),
  );
  const { result } = renderHook(useModelChoices, {
    wrapper: ({ children }) => (
      <Provider stabilityCheck="always" store={store}>
        {children}
      </Provider>
    ),
  });
  await waitFor(() => expect(result.current.warning).toContain("Claude Code setting unavailable"));
  expect(store.getState().uiPrefs.claudeCode.value).toBeNull();
  expect(getClaudeCodeSubscription).toHaveBeenCalledTimes(1);
  expect(
    vi
      .mocked(piRpcGetAvailableModelsSnapshot)
      .mock.calls.every(([request]) => request?.source === "general"),
  ).toBe(true);
});
