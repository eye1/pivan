import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useDictation } from "../hooks/useDictation";

// Mock Tauri APIs
const mockInvoke = vi.fn();
const mockListen = vi.fn();
const unlistenFns: Array<() => void> = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => {
    const result = mockListen(...args);
    // Store unlisten for cleanup
    if (result instanceof Promise) {
      return result;
    }
    return Promise.resolve(result);
  },
}));

vi.mock("../lib/dictationService", () => ({
  injectText: vi.fn(),
}));

describe("useDictation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Default: listen returns a Promise resolving to an unlisten function
    mockListen.mockReturnValue(Promise.resolve(() => {}));
    mockInvoke.mockResolvedValue(undefined);
  });

  afterEach(() => {
    // Call stored unlisten fns
    unlistenFns.forEach((fn) => fn());
    unlistenFns.length = 0;
  });

  describe("initial state", () => {
    it("starts idle", () => {
      const { result } = renderHook(() => useDictation());
      expect(result.current.dictationState.kind).toBe("idle");
      expect(result.current.isListening).toBe(false);
      expect(result.current.dictationAvailable).toBe(true);
    });
  });

  describe("toggleDictation", () => {
    it("starts dictation when toggled from idle", async () => {
      const { result } = renderHook(() => useDictation());

      await act(async () => {
        result.current.toggleDictation();
      });

      expect(result.current.isListening).toBe(true);
      expect(mockInvoke).toHaveBeenCalledWith("start_dictation");
    });

    it("stops dictation when toggled from listening", async () => {
      const { result } = renderHook(() => useDictation());

      // Start first
      await act(async () => {
        result.current.toggleDictation();
      });
      expect(result.current.isListening).toBe(true);

      // Then stop
      await act(async () => {
        result.current.toggleDictation();
      });

      expect(result.current.isListening).toBe(false);
      expect(mockInvoke).toHaveBeenCalledWith("stop_dictation");
    });

    it("resets error state to idle before starting", async () => {
      const { result } = renderHook(() => useDictation());

      // Force error state via error event — we need to trigger the error listener
      // Simulate by calling start_dictation that fails
      mockInvoke.mockRejectedValueOnce(new Error("test error"));

      await act(async () => {
        result.current.toggleDictation();
      });

      expect(result.current.dictationState.kind).toBe("error");

      // Now start again — should reset to idle then listening
      mockInvoke.mockResolvedValueOnce(undefined);

      await act(async () => {
        result.current.toggleDictation();
      });

      expect(result.current.isListening).toBe(true);
      expect(mockInvoke).toHaveBeenCalledTimes(2);
    });

    it("ignores duplicate start when already running", async () => {
      const { result } = renderHook(() => useDictation());

      await act(async () => {
        result.current.toggleDictation();
      });
      expect(mockInvoke).toHaveBeenCalledTimes(1);

      // Toggle again without stopping first
      await act(async () => {
        result.current.startDictation();
      });

      // Should not call invoke again because runningRef prevents it
      expect(mockInvoke).toHaveBeenCalledTimes(1);
    });

    it("handles start_dictation failure gracefully", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("No microphone"));

      const { result } = renderHook(() => useDictation());

      await act(async () => {
        result.current.toggleDictation();
      });

      expect(result.current.dictationState.kind).toBe("error");
      expect(result.current.isListening).toBe(false);
    });
  });

  describe("event listeners", () => {
    it("subscribes to dictation-result and dictation-error events", () => {
      renderHook(() => useDictation());

      expect(mockListen).toHaveBeenCalledWith(
        "dictation-result",
        expect.any(Function),
      );
      expect(mockListen).toHaveBeenCalledWith(
        "dictation-error",
        expect.any(Function),
      );
    });

    it("subscribes to toggle-dictation menu event", () => {
      renderHook(() => useDictation());

      expect(mockListen).toHaveBeenCalledWith(
        "toggle-dictation",
        expect.any(Function),
      );
    });
  });
});
