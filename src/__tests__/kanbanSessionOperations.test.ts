import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PiRpcResponsePayload } from "../types/piRpc";
import { kanbanSessionOperations as sessions } from "../features/kanban/adapters/sessionOperations";
import { piRpcSendRawAndWaitForResponse } from "../services/piRpc";

const resumeExistingRpc = (id: string, sessionPath: string) =>
  piRpcSendRawAndWaitForResponse(id, JSON.stringify({ type: "resume_session", sessionPath }), [
    "resume_session",
    "switch_session",
  ]);

const { invoke, listen } = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen }));

let deliver: (event: { payload: PiRpcResponsePayload }) => void;
const unlisten = vi.fn();
async function respond(command: string, data: unknown, success?: boolean) {
  await vi.advanceTimersByTimeAsync(0);
  deliver({ payload: { sessionId: "sid", command, data, success } });
}
function correlated(index: number, success: boolean | undefined, data: unknown = null) {
  const { type: command, id: responseId } = JSON.parse(invoke.mock.calls[index][1].json);
  deliver({ payload: { sessionId: "sid", command, responseId, success, data } });
  return responseId;
}
function sent(payload: object) {
  expect(invoke).toHaveBeenCalledTimes(1);
  expect(invoke).toHaveBeenCalledWith("pi_rpc_send_raw", {
    sessionId: "sid",
    json: JSON.stringify(payload),
  });
  expect(unlisten).toHaveBeenCalledTimes(1);
}
beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  invoke.mockResolvedValue(undefined);
  listen.mockImplementation(async (_event, callback) => {
    deliver = callback;
    return unlisten;
  });
});
afterEach(() => vi.useRealTimers());

describe("Kanban session wire compatibility", () => {
  it.each([
    [{ modelId: "old" }, "old"],
    [{ id: "current", modelId: "old" }, "current"],
    [{ id: "", modelId: "old" }, null],
  ] as const)("reads model wire fields %j with current ID precedence", async (fields, id) => {
    const pending = sessions.readCurrentModel("sid");
    await respond("get_state", { model: { ...fields, provider: "p" } }, true);
    await expect(pending).resolves.toEqual(id === null ? null : { provider: "p", id });
  });

  it.each([true, false, undefined])(
    "requires positive acknowledgement and effective state, retrying an unconfirmed setting: %s",
    async (success) => {
      const pending = sessions.setExplicitModel("sid", { provider: "p", id: "family/model" });
      let attempt = 1;
      await vi.advanceTimersByTimeAsync(0);
      const firstId = correlated(0, success);
      if (success !== true) {
        await vi.advanceTimersByTimeAsync(1499);
        expect(invoke).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        expect(correlated(1, true)).not.toBe(firstId);
        attempt++;
      }
      await vi.advanceTimersByTimeAsync(0);
      correlated(attempt, true, { model: { provider: "p", modelId: "family/model" } });
      await expect(pending).resolves.toBeUndefined();
      expect(invoke).toHaveBeenLastCalledWith("pi_rpc_release_launch_model_hold", {
        sessionId: "sid",
      });
    },
  );
  it("refuses strict model state mismatch after acknowledgement", async () => {
    const pending = sessions.setExplicitModel("sid", { provider: "p", id: "m" });
    const rejected = expect(pending).rejects.toThrow("requested model as active");
    await vi.advanceTimersByTimeAsync(0);
    for (const index of [0, 2]) {
      correlated(index, true);
      await vi.advanceTimersByTimeAsync(0);
      correlated(index + 1, true, { model: { provider: "p", id: "other", modelId: "m" } });
      if (index === 0) await vi.advanceTimersByTimeAsync(1500);
    }
    await rejected;
    expect(invoke).toHaveBeenCalledTimes(4);
  });
  it("refuses an unconfirmed strict settings response", async () => {
    const pending = sessions.setExplicitModel("sid", { provider: "p", id: "m" });
    const rejected = expect(pending).rejects.toThrow("Timed out");
    await vi.advanceTimersByTimeAsync(21_500);
    await rejected;
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(unlisten).toHaveBeenCalledTimes(2);
  });
  it.each(["high", "low"])(
    "confirms strict thinking effective state and rejects clamping to %s",
    async (effective) => {
      const pending = sessions.setExplicitThinking("sid", "high");
      const result =
        effective === "high"
          ? expect(pending).resolves.toBeUndefined()
          : expect(pending).rejects.toThrow("did not confirm the requested thinking");
      await vi.advanceTimersByTimeAsync(0);
      let command = JSON.parse(invoke.mock.calls[0][1].json);
      deliver({
        payload: {
          sessionId: "sid",
          command: command.type,
          responseId: command.id,
          success: true,
          data: { levels: ["off", "high"] },
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      command = JSON.parse(invoke.mock.calls[1][1].json);
      expect(command).toMatchObject({ type: "set_thinking_level", level: "high" });
      deliver({
        payload: {
          sessionId: "sid",
          command: command.type,
          responseId: command.id,
          success: true,
          data: {},
        },
      });
      await vi.advanceTimersByTimeAsync(0);
      command = JSON.parse(invoke.mock.calls[2][1].json);
      deliver({
        payload: {
          sessionId: "sid",
          command: command.type,
          responseId: command.id,
          success: true,
          data: { thinkingLevel: effective },
        },
      });
      await result;
    },
  );
  it("rejects unavailable strict thinking before setting it", async () => {
    const pending = sessions.setExplicitThinking("sid", "high");
    const rejected = expect(pending).rejects.toThrow("unavailable");
    await vi.advanceTimersByTimeAsync(0);
    const command = JSON.parse(invoke.mock.calls[0][1].json);
    deliver({
      payload: {
        sessionId: "sid",
        command: command.type,
        responseId: command.id,
        success: true,
        data: { levels: ["off"] },
      },
    });
    await rejected;
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it("waits for this exact session/prompt/id positive acceptance after submission", async () => {
    const pending = sessions.startInput("sid", "idle model");
    const settled = vi.fn();
    void pending.then(settled, settled);
    await vi.advanceTimersByTimeAsync(0);
    const command = JSON.parse(invoke.mock.calls[0][1].json);
    expect(command).toEqual({ id: expect.any(String), type: "prompt", message: "idle model" });
    expect(command.id).not.toBe("");
    expect(settled).not.toHaveBeenCalled();
    for (const payload of [
      { sessionId: "foreign", command: "prompt", responseId: command.id, success: true },
      { sessionId: "sid", command: "get_state", responseId: command.id, success: true },
      { sessionId: "sid", command: "prompt", responseId: "old", success: true },
      { sessionId: "sid", command: "prompt", success: true },
    ])
      deliver({ payload: { ...payload, data: null } });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).not.toHaveBeenCalled();
    deliver({
      payload: {
        sessionId: "sid",
        command: "prompt",
        responseId: command.id,
        success: true,
        data: null,
      },
    });
    await pending;
    expect(unlisten).toHaveBeenCalledOnce();
    expect(invoke).toHaveBeenCalledOnce();
  });
  it.each([false, undefined])("refuses nonpositive prompt response %s", async (success) => {
    const pending = sessions.startInput("sid", "fixture");
    const rejected = expect(pending).rejects.toThrow("did not confirm initial prompt acceptance");
    await vi.advanceTimersByTimeAsync(0);
    const command = JSON.parse(invoke.mock.calls[0][1].json);
    deliver({
      payload: { sessionId: "sid", command: "prompt", responseId: command.id, success, data: null },
    });
    await rejected;
    expect(unlisten).toHaveBeenCalledOnce();
  });
  it.each([
    [{ model: { provider: "p", id: "m" } }, { provider: "p", id: "m" }],
    [{ model: { provider: "p", modelId: "legacy" } }, { provider: "p", id: "legacy" }],
    [{ model: { provider: "p", id: "new", modelId: "old" } }, { provider: "p", id: "new" }],
    [{ model: { provider: 7, id: 8 } }, { provider: "7", id: "8" }],
    [{ model: { provider: "p", id: "", modelId: "old" } }, null],
    [{ model: { id: "m" } }, null],
    [{ model: { provider: "p" } }, null],
    [{ model: null }, null],
    [{}, null],
    [null, null],
    ["malformed", null],
  ])("projects current model from %j without leaking the envelope", async (data, expected) => {
    const result = sessions.readCurrentModel("sid");
    await respond("get_state", data, false);
    await expect(result).resolves.toEqual(expected);
    sent({ type: "get_state" });
  });
  it.each([
    [{ sessionName: "  Named session  " }, "Named session"],
    [{ sessionName: "" }, null],
    [{ sessionName: "  " }, null],
    [{ sessionName: 12 }, null],
    [{}, null],
    [null, null],
    ["malformed", null],
  ])("confirms name from %j", async (data, expected) => {
    const result = sessions.readSessionName("sid");
    await respond("get_state", data);
    await expect(result).resolves.toBe(expected);
    sent({ type: "get_state" });
  });
  it.each(["resume_session", "switch_session"])("accepts Resume alias %s", async (command) => {
    const result = resumeExistingRpc("sid", "/saved path/session.jsonl");
    await respond(command, {});
    await expect(result).resolves.toBeUndefined();
    sent({ type: "resume_session", sessionPath: "/saved path/session.jsonl" });
  });
  it("sends the exact name payload without extra confirmation calls", async () => {
    const name = sessions.setSessionName("sid", "T1017 · name");
    await respond("set_session_name", {});
    await name;
    sent({ type: "set_session_name", name: "T1017 · name" });
  });
  it.each(["error", "errorMessage", "message"])(
    "retains rejected name error detail from %s",
    async (field) => {
      const result = sessions.readSessionName("sid");
      const rejected = expect(result).rejects.toThrow("Pi RPC rejected get_state: denied");
      await respond("get_state", { [field]: "  denied  " }, false);
      await rejected;
    },
  );
  const operations = [
    ["prompt", 10_000, () => sessions.startInput("sid", "fixture")],
    ["get_state", 3_000, () => sessions.readCurrentModel("sid")],
    ["get_state", 10_000, () => sessions.readSessionName("sid")],
    ["set_session_name", 10_000, () => sessions.setSessionName("sid", "name")],
    ["resume_session/switch_session", 10_000, () => resumeExistingRpc("sid", "/saved")],
  ] as const;
  it.each(operations)(
    "retains %s timeout %d and listener cleanup",
    async (command, timeout, run) => {
      const result = run();
      const settled = vi.fn();
      void result.then(settled, settled);
      const rejected = expect(result).rejects.toThrow(
        `Timed out waiting for Pi RPC response ${command} in session sid`,
      );
      await vi.advanceTimersByTimeAsync(timeout - 1);
      expect(settled).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await rejected;
      expect(unlisten).toHaveBeenCalledTimes(1);
      expect(invoke).toHaveBeenCalledTimes(1);
    },
  );
  it.each(operations)(
    "preserves native rejection identity for %s",
    async (_command, _timeout, run) => {
      const error = new Error("native transport failed");
      invoke.mockRejectedValueOnce(error);
      await expect(run()).rejects.toBe(error);
      expect(unlisten).toHaveBeenCalledTimes(1);
    },
  );
  it.each([
    ["set_session_name", () => sessions.setSessionName("sid", "name")],
    ["switch_session", () => resumeExistingRpc("sid", "/saved")],
  ] as const)("retains failed acknowledgement for %s", async (command, run) => {
    const result = run();
    const rejected = expect(result).rejects.toThrow(`Pi RPC rejected ${command}: denied`);
    await respond(command, { error: "denied" }, false);
    await rejected;
  });
});
