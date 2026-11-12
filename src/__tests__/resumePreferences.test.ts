import { beforeEach, describe, expect, it, vi } from "vitest";
import { restorePiResumePreferences } from "../features/session-interaction/adapters/resumePreferences";

const io = vi.hoisted(() => ({ rpc: vi.fn(), auth: vi.fn(), catalog: vi.fn() }));
vi.mock("../services/piRpc", () => ({
  piRpcSendRawAndWaitForResponsePayload: io.rpc,
  piRpcGetAvailableModelsSnapshot: io.catalog,
}));
vi.mock("../features/session-interaction/adapters/piAuth", () => ({
  piAuthListProviders: io.auth,
}));
import {
  restoreResumePreferences,
  type ResumeRuntimeState,
} from "../features/session-interaction/application/resumePreferences";

const a = { provider: "fixture", id: "A" };
const b = { provider: "fixture", id: "B" };
const defaults = { model: a, thinkingLevel: "medium" };
function runtime(initial: ResumeRuntimeState, levels = ["off", "low", "medium", "high"]) {
  const current = structuredClone(initial);
  const state = vi.fn(async () => structuredClone(current));
  const setModel = vi.fn(async (model: NonNullable<ResumeRuntimeState["model"]>) => {
    current.model = model;
    return true;
  });
  const setThinking = vi.fn(async (level: string) => {
    current.thinkingLevel = level;
    return true;
  });
  return { state, setModel, setThinking, levels: vi.fn(async () => levels) };
}

describe("Claude Code saved model restoration", () => {
  it("refuses disabled/signed-out saved provider instead of using an API default", async () => {
    const ports = runtime({ model: a, thinkingLevel: "off" });
    ports.setModel.mockResolvedValue(false);
    await expect(
      restoreResumePreferences(
        { model: { provider: "claude-code", id: "sonnet" }, thinkingLevel: "high" },
        defaults,
        ports,
      ),
    ).rejects.toThrow("Saved Claude Code model is unavailable");
    expect(ports.setModel).toHaveBeenCalledTimes(1);
    expect(ports.setModel).toHaveBeenCalledWith({ provider: "claude-code", id: "sonnet" });
    expect(ports.setThinking).not.toHaveBeenCalled();
  });
  it("restores the authenticated saved provider without replacing it with an App default", async () => {
    const ports = runtime({ model: a, thinkingLevel: "off" });
    const model = { provider: "claude-code", id: "sonnet" };
    await restoreResumePreferences({ model, thinkingLevel: "high" }, defaults, ports);
    expect(ports.setModel).toHaveBeenCalledTimes(1);
    expect(ports.setModel).toHaveBeenCalledWith(model);
    expect((await ports.state()).model).toEqual(model);
  });
});

describe("Resume preference RPC adapter", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });
  it.each(["configured", "missing", "unknown"])(
    "requires independent %s auth before App fallback and correlates every request",
    async (status) => {
      let model = b;
      const calls: string[] = [];
      io.auth.mockResolvedValue({ providers: [{ id: "fixture", status }] });
      io.catalog.mockResolvedValue({ models: [a, b] });
      io.rpc.mockImplementation(async (sid: string, raw: string, expected: string[]) => {
        const command = JSON.parse(raw);
        expect(sid).toBe("exact-resume");
        expect(command.id).toEqual(expect.any(String));
        expect(expected).toEqual([command.type]);
        calls.push(command.type);
        if (command.type === "set_model") model = a;
        return {
          success: true,
          data:
            command.type === "get_state"
              ? { model, thinkingLevel: "off" }
              : command.type === "get_available_models"
                ? { models: [a, b] }
                : { levels: ["off", "medium"] },
        };
      });
      await restorePiResumePreferences({
        sessionId: "exact-resume",
        savedSettings: { model: null, thinkingLevel: "off" },
        defaultModel: a,
        defaultThinking: "medium",
      });
      expect(io.auth).toHaveBeenCalledTimes(1);
      expect(calls.includes("set_model")).toBe(status === "configured");
      expect(calls).not.toContain("set_thinking_level");
      expect(calls).not.toContain("set_setting");
      expect(calls).not.toContain("get_available_models");
    },
  );
  it("retains real state and transport failures", async () => {
    io.rpc.mockResolvedValue({ success: false, error: "saved file could not be opened" });
    await expect(
      restorePiResumePreferences({ sessionId: "s", defaultModel: null, defaultThinking: null }),
    ).rejects.toThrow("saved file could not be opened");
    io.rpc.mockRejectedValue(new Error("transport timeout"));
    await expect(
      restorePiResumePreferences({ sessionId: "s", defaultModel: null, defaultThinking: null }),
    ).rejects.toThrow("transport timeout");
    expect(io.auth).not.toHaveBeenCalled();
  });
});

describe("Resume-only preference policy", () => {
  it.each(["high", "off"])(
    "retains last effective B/%s under divergent App defaults in a cold runtime",
    async (thinkingLevel) => {
      const saved = { model: b, thinkingLevel };
      const ports = runtime(saved);
      await restoreResumePreferences(saved, defaults, ports);
      expect(ports.setModel).not.toHaveBeenCalled();
      expect(ports.setThinking).not.toHaveBeenCalled();
      expect(await ports.state()).toEqual(saved);
    },
  );
  it("keeps independent sessions isolated", async () => {
    const one = runtime({ model: a, thinkingLevel: "low" });
    const two = runtime({ model: b, thinkingLevel: "high" });
    await Promise.all([
      restoreResumePreferences({ model: a, thinkingLevel: "low" }, defaults, one),
      restoreResumePreferences({ model: b, thinkingLevel: "high" }, defaults, two),
    ]);
    expect(await one.state()).toEqual({ model: a, thinkingLevel: "low" });
    expect(await two.state()).toEqual({ model: b, thinkingLevel: "high" });
  });
  it.each([
    { model: null, thinkingLevel: null },
    { model: null, thinkingLevel: "off" },
    { model: b, thinkingLevel: null },
    { model: b, thinkingLevel: "bogus" },
  ])("falls back independently for missing/unusable values: %j", async (saved) => {
    const ports = runtime({ model: b, thinkingLevel: "low" });
    await restoreResumePreferences(saved, defaults, ports);
    expect(ports.setModel).toHaveBeenCalledTimes(saved.model ? 0 : 1);
    const expected = saved.thinkingLevel === "off" ? "off" : "medium";
    expect(await ports.state()).toEqual({ model: saved.model ?? a, thinkingLevel: expected });
  });
  it("uses App model fallback when Pi could not restore saved model, retaining compatible thinking", async () => {
    const ports = runtime({ model: a, thinkingLevel: "high" });
    await restoreResumePreferences({ model: b, thinkingLevel: "high" }, defaults, ports);
    expect(ports.setModel).toHaveBeenCalledWith(a);
    expect(ports.setThinking).not.toHaveBeenCalled();
  });
  it("orders model before capability verification and supported thinking fallback", async () => {
    const ports = runtime({ model: a, thinkingLevel: "low" }, ["off", "medium"]);
    await restoreResumePreferences({ model: b, thinkingLevel: "high" }, defaults, ports);
    expect(ports.setModel.mock.invocationCallOrder[0]).toBeLessThan(
      ports.levels.mock.invocationCallOrder[0],
    );
    expect(ports.setThinking).toHaveBeenCalledExactlyOnceWith("medium");
  });
  it.each([{ levels: [] }, { levels: ["off"] }])(
    "never sends unsupported saved or default levels: %j",
    async ({ levels }) => {
      const ports = runtime({ model: b, thinkingLevel: "off" }, levels);
      await restoreResumePreferences({ model: b, thinkingLevel: "high" }, defaults, ports);
      expect(ports.setThinking).not.toHaveBeenCalled();
    },
  );
  it("falls back after explicit saved thinking rejection without replaying the rejected level", async () => {
    const ports = runtime({ model: b, thinkingLevel: "low" });
    ports.setThinking.mockResolvedValueOnce(false);
    await restoreResumePreferences({ model: b, thinkingLevel: "high" }, defaults, ports);
    expect(ports.setThinking.mock.calls).toEqual([["high"], ["medium"]]);
  });
  it("retains usable Pi fallback if configured App model is unavailable", async () => {
    const ports = runtime({ model: b, thinkingLevel: "off" });
    ports.setModel.mockResolvedValue(false);
    await restoreResumePreferences({ model: null, thinkingLevel: "off" }, defaults, ports);
    expect(await ports.state()).toEqual({ model: b, thinkingLevel: "off" });
  });
  it("preserves genuine transport/state failure and never continues without a model", async () => {
    const ports = runtime({ model: null, thinkingLevel: "off" });
    ports.setModel.mockResolvedValue(false);
    await expect(restoreResumePreferences(undefined, defaults, ports)).rejects.toThrow(
      "no usable model",
    );
    ports.state.mockRejectedValue(new Error("transport disconnected"));
    await expect(restoreResumePreferences(undefined, defaults, ports)).rejects.toThrow(
      "transport disconnected",
    );
    expect(ports.setThinking).not.toHaveBeenCalled();
  });
  it("suppresses settings and confirmation after disposal", async () => {
    const ports = runtime({ model: b, thinkingLevel: "low" });
    let active = true;
    ports.levels.mockImplementation(async () => {
      active = false;
      return ["medium"];
    });
    await restoreResumePreferences(
      { model: b, thinkingLevel: null },
      defaults,
      ports,
      () => active,
    );
    expect(ports.setThinking).not.toHaveBeenCalled();
    expect(ports.state).toHaveBeenCalledTimes(1);
  });
});
