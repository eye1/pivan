import { describe, expect, it, vi } from "vitest";
import { applyDefaultPiModelPreference } from "../features/session-launch/adapters/defaultModel";
import { piModelFilterMatch } from "../shared/piModel";

describe("defaultPiModel helpers", () => {
  it("matches model filter text by provider, id, and provider/id case-insensitively", () => {
    const model = { provider: "OpenAI", id: "GPT-5" };

    expect(piModelFilterMatch(model, "open")).toBe(true);
    expect(piModelFilterMatch(model, "gpt")).toBe(true);
    expect(piModelFilterMatch(model, "openai/gpt")).toBe(true);
    expect(piModelFilterMatch(model, "anthropic")).toBe(false);
  });

  it("sends set_model when the saved default is available", async () => {
    const sendRaw = vi.fn(async () => undefined);

    const result = await applyDefaultPiModelPreference({
      sessionId: "sid-1",
      defaultModel: { provider: "openai", id: "gpt-5" },
      getAvailableModels: vi.fn(async () => ({ models: [{ provider: "openai", id: "gpt-5" }] })),
      sendRaw,
    });

    expect(result).toEqual({ applied: true, modelLabel: "openai/gpt-5", warning: null });
    expect(sendRaw).toHaveBeenCalledWith(
      "sid-1",
      JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
  });

  it("falls back without sending stale set_model when the saved default is unavailable", async () => {
    const sendRaw = vi.fn(async () => undefined);

    const result = await applyDefaultPiModelPreference({
      sessionId: "sid-1",
      defaultModel: { provider: "openai", id: "missing" },
      getAvailableModels: vi.fn(async () => ({ models: [{ provider: "openai", id: "gpt-5" }] })),
      sendRaw,
    });

    expect(result.applied).toBe(false);
    expect(result.warning).toContain("Default Pi model openai/missing is unavailable");
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it("refuses an unavailable Claude Code default rather than permitting a paid fallback", async () => {
    const sendRaw = vi.fn(async () => undefined);
    await expect(
      applyDefaultPiModelPreference({
        sessionId: "sid-1",
        defaultModel: { provider: "claude-code", id: "sonnet" },
        getAvailableModels: vi.fn(async () => ({
          models: [{ provider: "anthropic", id: "sonnet" }],
        })),
        sendRaw,
      }),
    ).rejects.toThrow("Enable the integration");
    expect(sendRaw).not.toHaveBeenCalled();
  });

  it("preserves upstream and unknown provider identities without a model allowlist", async () => {
    const sendRaw = vi.fn(async () => undefined);
    const models = [
      { provider: "qwen-token-plan", id: "qwen-max" },
      { provider: "qwen-token-plan-individual", id: "qwen-max" },
      { provider: "baseten", id: "meta-llama/Llama-3.1-8B-Instruct" },
      { provider: "future-provider", id: "future-model" },
      { provider: "anthropic", id: "claude-opus-5-5" },
      { provider: "github-copilot", id: "claude-opus-5.5" },
      { provider: "openai", id: "gpt-6-sol" },
      { provider: "openai", id: "gpt-6-luna" },
      { provider: "xai", id: "grok-4.7" },
    ];

    for (const defaultModel of models) {
      const result = await applyDefaultPiModelPreference({
        sessionId: "sid-1",
        defaultModel,
        getAvailableModels: vi.fn(async () => ({ models })),
        sendRaw,
      });

      expect(result).toEqual({
        applied: true,
        modelLabel: `${defaultModel.provider}/${defaultModel.id}`,
        warning: null,
      });
      expect(sendRaw).toHaveBeenLastCalledWith(
        "sid-1",
        JSON.stringify({
          type: "set_model",
          provider: defaultModel.provider,
          modelId: defaultModel.id,
        }),
      );
    }
  });
});
