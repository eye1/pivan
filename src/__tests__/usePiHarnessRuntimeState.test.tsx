import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { usePiHarnessRuntimeState } from "../hooks/usePiHarnessRuntimeState";

function renderRuntimeState() {
  return renderHook(() =>
    usePiHarnessRuntimeState({
      setInputText: vi.fn(),
      inputRef: { current: null },
    }),
  );
}

describe("usePiHarnessRuntimeState", () => {
  it("keeps model and resume picker visibility derived from event-owned data", () => {
    const { result } = renderRuntimeState();

    expect(result.current.showModelPicker).toBe(false);
    expect(result.current.showResumePicker).toBe(false);

    act(() => {
      result.current.rpcSetters.setAvailableModels([{ provider: "openai", id: "gpt-5" }]);
      result.current.rpcSetters.setResumeSessions([
        { id: "session-1", path: "/tmp/session.jsonl", label: "Session", timestamp: "2026" },
      ]);
    });

    expect(result.current.showModelPicker).toBe(true);
    expect(result.current.showResumePicker).toBe(true);

    act(() => {
      result.current.setUserClosedModelPicker(true);
      result.current.setUserClosedResumePicker(true);
    });

    expect(result.current.showModelPicker).toBe(false);
    expect(result.current.showResumePicker).toBe(false);

    act(() => {
      result.current.rpcSetters.setAvailableModels([{ provider: "anthropic", id: "claude" }]);
      result.current.rpcSetters.setResumeSessions([
        { id: "session-2", path: "/tmp/next.jsonl", label: "Next", timestamp: "2026" },
      ]);
    });

    expect(result.current.showModelPicker).toBe(true);
    expect(result.current.showResumePicker).toBe(true);
  });

  it("separates settings data from user-requested settings modal visibility", () => {
    const { result } = renderRuntimeState();

    act(() => {
      result.current.rpcSetters.setSettingsData({ thinkingLevel: " high " });
    });

    expect(result.current.currentThinkingLevel).toBe("high");
    expect(result.current.showSettings).toBe(false);

    act(() => {
      result.current.setUserRequestedSettings(true);
    });
    expect(result.current.showSettings).toBe(true);

    act(() => {
      result.current.setUserClosedSettings(true);
    });
    expect(result.current.showSettings).toBe(false);
  });
});
