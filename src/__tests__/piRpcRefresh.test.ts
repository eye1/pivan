import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  refreshPiRpcCommands,
  refreshPiRpcSettings,
  refreshPiRpcSessionSnapshot,
  refreshPiRpcStats,
  probePiRpcState,
  sendPiContextRead,
} from "../services/piRpcRefresh";

const { mockSendRaw } = vi.hoisted(() => ({
  mockSendRaw: vi.fn(),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcSendRaw: (sessionId: string, json: string) => mockSendRaw(sessionId, json),
}));

describe("piRpcRefresh helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("sends unique correlated read-only probes and preserves send rejection", async () => {
    mockSendRaw.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("disconnected"));
    const first = probePiRpcState("sid-1");
    const second = probePiRpcState("sid-1");
    expect(first.requestId).not.toBe(second.requestId);
    expect(JSON.parse(mockSendRaw.mock.calls[0][1])).toEqual({
      type: "get_state",
      id: first.requestId,
    });
    expect(JSON.parse(mockSendRaw.mock.calls[1][1])).toEqual({
      type: "get_state",
      id: second.requestId,
    });
    await expect(first.sent).resolves.toBeUndefined();
    await expect(second.sent).rejects.toThrow("disconnected");
  });

  it("serializes correlated context reads without provider commands and preserves failures", async () => {
    for (const command of ["get_state", "get_messages", "get_session_stats"] as const) {
      mockSendRaw.mockResolvedValueOnce(undefined);
      await sendPiContextRead("origin", command, `context-${command}`);
      expect(mockSendRaw).toHaveBeenLastCalledWith(
        "origin",
        JSON.stringify({ type: command, id: `context-${command}` }),
      );
    }
    mockSendRaw.mockRejectedValueOnce(new Error("disconnected"));
    await expect(sendPiContextRead("origin", "get_messages", "failed")).rejects.toThrow(
      "disconnected",
    );
  });

  it("requests session stats", () => {
    refreshPiRpcStats("sid-1");
    expect(mockSendRaw).toHaveBeenCalledWith(
      "sid-1",
      JSON.stringify({ type: "get_session_stats" }),
    );
  });

  it("refreshes session snapshot with state first, then stats", () => {
    refreshPiRpcSessionSnapshot("sid-2");

    expect(mockSendRaw).toHaveBeenNthCalledWith(1, "sid-2", JSON.stringify({ type: "get_state" }));
    expect(mockSendRaw).toHaveBeenNthCalledWith(
      2,
      "sid-2",
      JSON.stringify({ type: "get_session_stats" }),
    );
  });

  it("requests commands and settings", () => {
    refreshPiRpcCommands("sid-3");
    refreshPiRpcSettings("sid-3");

    expect(mockSendRaw).toHaveBeenNthCalledWith(
      1,
      "sid-3",
      JSON.stringify({ type: "get_commands" }),
    );
    expect(mockSendRaw).toHaveBeenNthCalledWith(
      2,
      "sid-3",
      JSON.stringify({ type: "get_settings" }),
    );
  });
});
