import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { kanbanStartClaim, taskReadyOperation } from "../services/taskReady";
import { taskStartOperation } from "../services/taskStart";
import { taskSuccessorOperation } from "../services/taskSuccessor";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
describe("production admission adapter compatibility (transport replaced)", () => {
  beforeEach(() => vi.resetAllMocks());
  it.each(["claimed", "already-consumed", "skipped", "uncertain", "rejected"])(
    "passes the authoritative %s outcome through unchanged",
    async (status) => {
      const result = { status, taskPath: "/fixture/task", message: "native evidence" };
      vi.mocked(invoke).mockResolvedValue(result);
      expect(
        await taskStartOperation({ sessionId: "origin", requestId: "request" }, "verify"),
      ).toBe(result);
      expect(invoke).toHaveBeenLastCalledWith("task_start_operation", {
        sessionId: "origin",
        requestId: "request",
        operation: "verify",
        outcome: null,
      });
      expect(await taskReadyOperation("origin", "event", "finish", "uncertain")).toBe(result);
      expect(invoke).toHaveBeenLastCalledWith("pi_rpc_task_ready", {
        sessionId: "origin",
        eventId: "event",
        operation: "finish",
        outcome: "uncertain",
      });
      expect(await taskSuccessorOperation("request", "begin")).toBe(result);
      expect(invoke).toHaveBeenLastCalledWith("task_successor_operation", {
        id: "request",
        operation: "begin",
        outcome: undefined,
      });
    },
  );
  it("keeps exclusion token payload and rejection without inventing success", async () => {
    vi.mocked(invoke).mockResolvedValueOnce("token");
    expect(await kanbanStartClaim("/fixture/task")).toBe("token");
    expect(invoke).toHaveBeenLastCalledWith("kanban_start_claim", {
      taskPath: "/fixture/task",
      releaseToken: undefined,
    });
    const error = new Error("unknown launch outcome");
    vi.mocked(invoke).mockRejectedValueOnce(error);
    await expect(kanbanStartClaim("/fixture/task", "token")).rejects.toBe(error);
    expect(invoke).toHaveBeenLastCalledWith("kanban_start_claim", {
      taskPath: "/fixture/task",
      releaseToken: "token",
    });
  });
});
