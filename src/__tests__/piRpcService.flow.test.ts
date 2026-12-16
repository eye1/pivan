import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PiRpcResponsePayload } from "../types/piRpc";

const { mockInvoke, mockListen } = vi.hoisted(() => ({
  mockInvoke: vi.fn(),
  mockListen: vi.fn(),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

import {
  piRpcSendRaw,
  piRpcSendRawAndWaitForResponse,
  piRpcListSessionsSnapshot,
  piRpcLoadSessionActivity,
  piRpcHydrateActivityEntry,
  piRpcCloseSession,
  piRpcStartSession,
} from "../services/piRpc";
import { PiRpcPreSpawnRejection } from "../shared/piRpcStartup";

type ListenCallback = (event: { payload: PiRpcResponsePayload }) => void;

async function flushSettlement() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("piRpc service wrappers", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("leaves malformed raw JSON and its rejection to native transport", async () => {
    const json = '{"type":';
    const nativeError = new Error("native JSON parse failed");
    mockInvoke.mockRejectedValueOnce(nativeError);

    await expect(piRpcSendRaw("s1", json)).rejects.toBe(nativeError);
    expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_send_raw", { sessionId: "s1", json });
  });

  it("passes fresh intent independently of a reserved path or Start authority", async () => {
    mockInvoke.mockResolvedValue(7);
    for (const options of [
      { freshConversation: true, taskGuidanceRole: "task-worker" },
      { freshConversation: true },
      {},
    ] as const) {
      await expect(
        piRpcStartSession("session", undefined, {
          sessionPath: "/reserved.jsonl",
          ...options,
        }),
      ).resolves.toBe(7);
      expect(mockInvoke).toHaveBeenLastCalledWith("pi_rpc_start_session", {
        sessionId: "session",
        sessionPrompt: null,
        sessionPath: "/reserved.jsonl",
        sessionContext: null,
        ...options,
      });
    }
  });

  describe("native pre-spawn rejection", () => {
    it("normalizes only a strict native envelope bound to the attempted RPC", async () => {
      mockInvoke.mockRejectedValue(
        "PIVAN_PRESPAWN_REJECTED:" +
          JSON.stringify({ schemaVersion: 1, sessionId: "attempt", message: "Protected capacity" }),
      );
      await expect(piRpcStartSession("attempt")).rejects.toBeInstanceOf(PiRpcPreSpawnRejection);
      await expect(piRpcStartSession("attempt")).rejects.toMatchObject({
        sessionId: "attempt",
        message: "Protected capacity",
      });
    });
    it.each([
      "Transport disconnected",
      "Task-start retained channel capacity reached",
      "PIVAN_PRESPAWN_REJECTED:{partial",
      "PIVAN_PRESPAWN_REJECTED:" +
        JSON.stringify({ schemaVersion: 1, sessionId: "foreign", message: "capacity" }),
      "PIVAN_PRESPAWN_REJECTED:" +
        JSON.stringify({ schemaVersion: 2, sessionId: "attempt", message: "capacity" }),
      "PIVAN_PRESPAWN_REJECTED:" +
        JSON.stringify({
          schemaVersion: 1,
          sessionId: "attempt",
          message: "capacity",
          extra: true,
        }),
    ])("preserves unknown/stale diagnostics without rollback proof: %s", async (diagnostic) => {
      mockInvoke.mockRejectedValue(diagnostic);
      await expect(piRpcStartSession("attempt")).rejects.toBe(diagnostic);
    });
  });

  describe("piRpcListSessionsSnapshot", () => {
    it("transports additive scoped pagination and cancellation without changing legacy defaults", async () => {
      const picker = { scope: "dialog", generation: 2, cursor: "view:100" };
      mockInvoke.mockResolvedValue({ sessions: [], nextCursor: null, offset: 100 });
      await expect(piRpcListSessionsSnapshot("Literal-Query", picker)).resolves.toEqual({
        sessions: [],
        nextCursor: null,
        offset: 100,
      });
      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
        query: "Literal-Query",
        picker,
      });
      await piRpcListSessionsSnapshot(undefined, { scope: "dialog", generation: 3, cancel: true });
      expect(mockInvoke).toHaveBeenLastCalledWith("pi_rpc_list_sessions_snapshot", {
        query: undefined,
        picker: { scope: "dialog", generation: 3, cancel: true },
      });
    });
    it("transports an all-local metadata query without changing the summary contract", async () => {
      mockInvoke.mockResolvedValue({ sessions: [] });
      await expect(piRpcListSessionsSnapshot(" Older Name ")).resolves.toEqual({ sessions: [] });
      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot", {
        query: " Older Name ",
      });
    });
    it("loads a typed recent session snapshot through the backend", async () => {
      const sessions = [
        {
          id: "s1",
          path: "/tmp/s1.jsonl",
          label: "Session 1",
          timestamp: "2026-07-22T10:00:00Z",
          sortKey: "2026-07-22T10:00:00Z",
        },
      ];
      mockInvoke.mockResolvedValueOnce({ sessions });

      await expect(piRpcListSessionsSnapshot()).resolves.toEqual({ sessions });

      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_list_sessions_snapshot");
    });
  });

  describe("piRpcLoadSessionActivity / piRpcHydrateActivityEntry / piRpcCloseSession", () => {
    it("loads session activity with an explicit stop message id", async () => {
      const entries = [{ type: "text", messageId: "m1" }];
      const activityRange = {
        sessionId: "saved",
        stopMessageId: "m-stop",
        complete: true,
        startMs: 1000,
        endMs: 54_627_787,
        activityCount: 2400,
      };
      mockInvoke.mockResolvedValueOnce({ sessionPath: "/s.jsonl", entries, activityRange });

      await expect(piRpcLoadSessionActivity("/s.jsonl", "m-stop")).resolves.toEqual({
        sessionPath: "/s.jsonl",
        entries,
        activityRange,
      });

      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_load_session_activity", {
        sessionPath: "/s.jsonl",
        stopMessageId: "m-stop",
      });
    });

    it("combines compact operator references outside the tail without retaining a second body list", async () => {
      const operator = {
        type: "compact",
        id: "saved-user",
        originalType: "user-input",
        title: "User",
        ts: 1,
        operatorKey: "exact-key",
        hydrateRef: { sessionPath: "/s.jsonl", messageId: "user" },
      };
      const tail = { type: "text", delta: "recent", ts: 2 };
      mockInvoke.mockResolvedValueOnce({
        sessionPath: "/s.jsonl",
        entries: [tail],
        operatorEntries: [operator],
      });
      await expect(piRpcLoadSessionActivity("/s.jsonl")).resolves.toEqual({
        sessionPath: "/s.jsonl",
        entries: [operator, tail],
      });
    });

    it("normalizes a missing stop message id to null", async () => {
      mockInvoke.mockResolvedValueOnce({ sessionPath: "/s.jsonl", entries: [] });

      await piRpcLoadSessionActivity("/s.jsonl");

      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_load_session_activity", {
        sessionPath: "/s.jsonl",
        stopMessageId: null,
      });
    });

    it("hydrates an activity entry through the backend", async () => {
      const entry = { type: "tool_use", id: "t1", name: "edit" };
      mockInvoke.mockResolvedValueOnce({ sessionPath: "/s.jsonl", entry });

      await expect(
        piRpcHydrateActivityEntry({ sessionPath: "/s.jsonl", messageId: "m1" }, "tool_use"),
      ).resolves.toEqual({ sessionPath: "/s.jsonl", entry });

      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_hydrate_activity_entry", {
        hydrateRef: { sessionPath: "/s.jsonl", messageId: "m1" },
        originalType: "tool_use",
      });
    });

    it("closes a pi-rpc session", async () => {
      mockInvoke.mockResolvedValueOnce(undefined);

      await expect(piRpcCloseSession("sid-1")).resolves.toBeUndefined();

      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_close_session", { sessionId: "sid-1" });
    });
  });

  describe("piRpcSendRawAndWaitForResponse", () => {
    function setupListener() {
      let captured: { callback: ListenCallback; removeListener: () => void } | null = null;
      const removeListener = vi.fn();
      mockListen.mockImplementationOnce((_event: string, callback: ListenCallback) => {
        captured = { callback, removeListener };
        return Promise.resolve(removeListener);
      });
      return {
        get captured() {
          return captured;
        },
        removeListener,
      };
    }

    it("resolves when a matching response event arrives and cleans up the listener", async () => {
      vi.useFakeTimers();
      mockInvoke.mockResolvedValueOnce(undefined);
      const harness = setupListener();

      const promise = piRpcSendRawAndWaitForResponse("sid-1", '{"type":"get_state"}', [
        "get_state",
      ]);

      await vi.advanceTimersByTimeAsync(0);
      expect(harness.captured).not.toBeNull();

      harness.captured!.callback({
        payload: { sessionId: "sid-1", command: "get_state", data: {} },
      });

      await expect(promise).resolves.toBeUndefined();
      expect(harness.removeListener).toHaveBeenCalledTimes(1);
      expect(mockListen).toHaveBeenCalledWith("pi-rpc:response", expect.any(Function));
      expect(mockInvoke).toHaveBeenCalledWith("pi_rpc_send_raw", {
        sessionId: "sid-1",
        json: '{"type":"get_state"}',
      });
    });

    it("ignores response events for other sessions or unexpected commands", async () => {
      vi.useFakeTimers();
      mockInvoke.mockResolvedValueOnce(undefined);
      const harness = setupListener();

      const promise = piRpcSendRawAndWaitForResponse("sid-1", "{}", ["get_state"], 5000);

      await vi.advanceTimersByTimeAsync(0);

      harness.captured!.callback({
        payload: { sessionId: "sid-other", command: "get_state", data: {} },
      });
      await vi.advanceTimersByTimeAsync(0);
      harness.captured!.callback({
        payload: { sessionId: "sid-1", command: "other_command", data: {} },
      });
      await vi.advanceTimersByTimeAsync(0);

      harness.captured!.callback({
        payload: { sessionId: "sid-1", command: "get_state", data: {} },
      });

      await expect(promise).resolves.toBeUndefined();
      expect(harness.removeListener).toHaveBeenCalledTimes(1);
    });

    it("rejects on timeout when no matching response arrives", async () => {
      vi.useFakeTimers();
      mockInvoke.mockResolvedValueOnce(undefined);
      const harness = setupListener();

      const promise = piRpcSendRawAndWaitForResponse("sid-1", "{}", ["get_state"], 1000);
      const assertion = expect(promise).rejects.toThrowError(
        /Timed out waiting for Pi RPC response/,
      );

      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(1000);
      await assertion;
      expect(harness.removeListener).toHaveBeenCalledTimes(1);
    });

    it("rejects when listen() fails", async () => {
      mockListen.mockImplementationOnce(() => Promise.reject(new Error("listen unavailable")));

      await expect(
        piRpcSendRawAndWaitForResponse("sid-1", "{}", ["get_state"]),
      ).rejects.toThrowError("listen unavailable");
    });

    it("rejects when the underlying send (piRpcSendRaw) fails and cleans up the listener", async () => {
      mockInvoke.mockRejectedValueOnce(new Error("send failed"));
      const harness = setupListener();

      const promise = piRpcSendRawAndWaitForResponse("sid-1", "{}", ["get_state"]);
      let reason: unknown = undefined;
      let resolved = false;
      promise.then(
        () => {
          resolved = true;
        },
        (error: unknown) => {
          reason = (error as Error).message;
        },
      );
      await flushSettlement();

      expect(resolved).toBe(false);
      expect(reason).toBe("send failed");
      expect(harness.removeListener).toHaveBeenCalledTimes(1);
    });

    it("cleans up the listener if it settles (timeout) before listen() resolves", async () => {
      vi.useFakeTimers();
      mockInvoke.mockResolvedValueOnce(undefined);

      const removeListener = vi.fn();
      let resolveListen!: () => void;
      mockListen.mockImplementationOnce((_event: string, _callback: ListenCallback) => {
        return new Promise<() => void>((resolve) => {
          resolveListen = () => resolve(removeListener);
        });
      });

      const promise = piRpcSendRawAndWaitForResponse("sid-1", "{}", ["get_state"], 1000);
      const assertion = expect(promise).rejects.toThrowError(
        /Timed out waiting for Pi RPC response/,
      );

      await vi.advanceTimersByTimeAsync(1000);
      await assertion;

      resolveListen();
      await vi.advanceTimersByTimeAsync(0);
      await Promise.resolve();
      await Promise.resolve();

      expect(removeListener).toHaveBeenCalledTimes(1);
      expect(mockInvoke).not.toHaveBeenCalledWith("pi_rpc_send_raw", expect.anything());
    });
  });
});
