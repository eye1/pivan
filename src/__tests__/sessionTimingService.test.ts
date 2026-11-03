import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { readSessionTiming, writeSessionTiming } from "../services/sessionTiming";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("session timing typed transport", () => {
  it("serializes only the exact live target and numeric snapshot contract", async () => {
    const snapshot = {
      lease: "7",
      revision: 2,
      totals: { idle: 0, wait: 100, stream: 200, tool: 300 },
    };
    vi.mocked(invoke).mockResolvedValueOnce(snapshot).mockResolvedValueOnce(3);
    expect(await readSessionTiming("rpc-a", "/saved/a")).toEqual(snapshot);
    expect(invoke).toHaveBeenNthCalledWith(1, "read_session_timing", {
      sessionId: "rpc-a",
      sessionPath: "/saved/a",
    });
    expect(await writeSessionTiming("rpc-a", "/saved/a", snapshot)).toBe(3);
    expect(invoke).toHaveBeenNthCalledWith(2, "write_session_timing", {
      sessionId: "rpc-a",
      sessionPath: "/saved/a",
      snapshot,
    });
  });
});
