import { describe, expect, it, vi } from "vitest";
import {
  applyDefaultPiThinkingLevelPreference,
  formatPiThinkingLevelLabel,
  uniqueThinkingLevels,
} from "../lib/defaultPiThinking";

describe("defaultPiThinking helpers", () => {
  it("formats labels with Use Pi default fallback for null", () => {
    expect(formatPiThinkingLevelLabel(null)).toBe("Use Pi default");
    expect(formatPiThinkingLevelLabel("high")).toBe("high");
  });

  it("normalizes Pi-provided thinkingLevels and dedupes", () => {
    expect(uniqueThinkingLevels(["off", "low", "low", "high"])).toEqual(["off", "low", "high"]);
  });

  it("falls back to the safe default list when Pi settings are unavailable", () => {
    const fallback = uniqueThinkingLevels(undefined);
    expect(fallback).toEqual(["off", "minimal", "low", "medium", "high", "xhigh"]);
    expect(uniqueThinkingLevels([])).toEqual(fallback);
    expect(uniqueThinkingLevels([1, 2])).toEqual(fallback);
  });

  it("sends set_thinking_level when the saved default is available", async () => {
    const sendRaw = vi.fn(async () => undefined);

    const result = await applyDefaultPiThinkingLevelPreference({
      sessionId: "sid-1",
      defaultLevel: "high",
      getSettingsSnapshot: vi.fn(async () => ({
        settings: { thinkingLevels: ["off", "low", "medium", "high", "xhigh"] },
      })),
      sendRaw,
    });

    expect(result).toEqual({ applied: true, warning: null });
    expect(sendRaw).toHaveBeenCalledWith(
      "sid-1",
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
  });

  it("sends no command when the saved default is null (Use Pi default)", async () => {
    const sendRaw = vi.fn(async () => undefined);
    const getSettingsSnapshot = vi.fn();

    const result = await applyDefaultPiThinkingLevelPreference({
      sessionId: "sid-1",
      defaultLevel: null,
      getSettingsSnapshot: getSettingsSnapshot as never,
      sendRaw,
    });

    expect(result).toEqual({ applied: false, warning: null });
    expect(sendRaw).not.toHaveBeenCalled();
    expect(getSettingsSnapshot).not.toHaveBeenCalled();
  });

  it("falls back without sending stale set_thinking_level when the saved level is unavailable", async () => {
    const sendRaw = vi.fn(async () => undefined);

    const result = await applyDefaultPiThinkingLevelPreference({
      sessionId: "sid-1",
      defaultLevel: "ultra",
      getSettingsSnapshot: vi.fn(async () => ({
        settings: { thinkingLevels: ["off", "low", "medium", "high"] },
      })),
      sendRaw,
    });

    expect(result.applied).toBe(false);
    expect(result.warning).toContain("Default Pi thinking level ultra is unavailable");
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it("returns a warning and sends no command when settings snapshot fails", async () => {
    const sendRaw = vi.fn(async () => undefined);

    const result = await applyDefaultPiThinkingLevelPreference({
      sessionId: "sid-1",
      defaultLevel: "high",
      getSettingsSnapshot: vi.fn(async () => {
        throw new Error("boom");
      }),
      sendRaw,
    });

    expect(result.applied).toBe(false);
    expect(result.warning).toContain("could not be verified");
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it("returns a warning when sendRaw fails", async () => {
    const sendRaw = vi.fn(async () => {
      throw new Error("send failed");
    });

    const result = await applyDefaultPiThinkingLevelPreference({
      sessionId: "sid-1",
      defaultLevel: "high",
      getSettingsSnapshot: vi.fn(async () => ({
        settings: { thinkingLevels: ["off", "low", "medium", "high"] },
      })),
      sendRaw,
    });

    expect(result.applied).toBe(false);
    expect(result.warning).toContain("could not be applied");
  });

  it("treats a whitespace-only saved level as Use Pi default", async () => {
    const sendRaw = vi.fn(async () => undefined);
    const getSettingsSnapshot = vi.fn();

    const result = await applyDefaultPiThinkingLevelPreference({
      sessionId: "sid-1",
      defaultLevel: "   ",
      getSettingsSnapshot: getSettingsSnapshot as never,
      sendRaw,
    });

    expect(result).toEqual({ applied: false, warning: null });
    expect(sendRaw).not.toHaveBeenCalled();
  });
});
