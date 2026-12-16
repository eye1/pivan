import { describe, expect, it } from "vitest";
import {
  buildLoginMethodGroups,
  isInteractiveLoginMethod,
  resolveProviderRef,
  methodDescription,
  methodLabel,
  promptInputType,
  promptSubmitLabel,
  safeEventSummary,
} from "../features/session-interaction/domain/piAuthDialogModel";
import type { PiAuthProviderOption } from "../features/session-interaction/adapters/piAuth";

const provider: PiAuthProviderOption = {
  id: "dual-provider",
  name: "Dual Provider",
  status: "missing",
  storedCredential: false,
  methods: [
    { type: "ambient", label: "Environment", interactive: false },
    { type: "api_key", label: "Key", interactive: true },
    { type: "oauth", label: "Account", interactive: true },
    { type: "oauth", label: "Unavailable", interactive: false },
  ],
};

describe("Pi auth dialog presentation", () => {
  it("groups OAuth before API keys, retaining provider/method identity, order and indices", () => {
    const second = { ...provider, id: "second" };
    const groups = buildLoginMethodGroups([provider, second]);
    expect(groups.map((group) => group.type)).toEqual(["oauth", "api_key"]);
    expect(
      groups.map((group) => group.entries.map((entry) => [entry.provider.id, entry.methodIndex])),
    ).toEqual([
      [
        ["dual-provider", 2],
        ["second", 2],
      ],
      [
        ["dual-provider", 1],
        ["second", 1],
      ],
    ]);
    expect(groups[0].entries[0].provider).toBe(provider);
    expect(groups[0].entries[0].method).toBe(provider.methods[2]);
    expect(groups[0].title).toBe("Subscription / account sign-in");
    expect(groups[0].description).toBe("Use a browser or device-code flow owned by Pi.");
    expect(groups[1].title).toBe("API key login");
    expect(groups[1].description).toBe(
      "Paste a provider API key into Pi's masked credential flow.",
    );
  });

  it("omits empty groups and excludes ambient/noninteractive methods", () => {
    expect(buildLoginMethodGroups([])).toEqual([]);
    expect(
      buildLoginMethodGroups([
        { ...provider, methods: [provider.methods[0], provider.methods[3]] },
      ]),
    ).toEqual([]);
    expect(
      buildLoginMethodGroups([{ ...provider, methods: [provider.methods[1]] }]).map(
        (group) => group.type,
      ),
    ).toEqual(["api_key"]);
    expect(isInteractiveLoginMethod({ type: "ambient", label: "Ambient", interactive: true })).toBe(
      false,
    );
  });

  it.each([
    [" DUAL-PROVIDER ", { kind: "match", provider }],
    [" dual provider ", { kind: "match", provider }],
    ["dual", { kind: "chooser", message: "No provider matched “dual”. Choose a provider below." }],
    ["", { kind: "chooser", message: null }],
    ["   ", { kind: "chooser", message: null }],
    [
      "unknown",
      { kind: "chooser", message: "No provider matched “unknown”. Choose a provider below." },
    ],
    [
      "ambiguous",
      { kind: "chooser", message: "Multiple providers match “ambiguous”. Choose one below." },
    ],
  ])("resolves provider reference %j", (ref, expected) => {
    expect(
      resolveProviderRef(
        [
          provider,
          { ...provider, id: "ambiguous", name: "Other" },
          { ...provider, id: "another", name: "Ambiguous" },
        ],
        ref,
      ),
    ).toEqual(expected);
  });

  it("preserves method labels and fallback copy", () => {
    expect(provider.methods.map(methodLabel)).toEqual([
      "Environment",
      "Key",
      "Account",
      "Unavailable",
    ]);
    expect(
      (["oauth", "api_key", "ambient"] as const).map((type) =>
        methodLabel({ type, label: "", interactive: true }),
      ),
    ).toEqual(["OAuth / subscription", "API key", "Ambient configuration"]);
    expect(methodDescription("oauth")).toBe("Browser/device sign-in through Pi");
    expect(methodDescription("api_key")).toBe("Masked API key entry");
  });

  it.each([
    ["select", "text", "Choose"],
    ["text", "text", "Send response to Pi"],
    ["manual_code", "text", "Send code to Pi"],
    ["secret", "password", "Send secret to Pi"],
  ] as const)("presents %s prompts without changing copy", (type, inputType, label) => {
    const prompt = { id: "synthetic", type, message: "Synthetic prompt" };
    expect(promptInputType(prompt)).toBe(inputType);
    expect(promptSubmitLabel(prompt)).toBe(label);
  });

  it("summarizes aliases without copying URL, code, or prompt values", () => {
    for (const type of ["auth", "auth_url"])
      expect(safeEventSummary({ type, url: "https://example.test/synthetic" })).toBe(
        "auth_url: browser sign-in is ready",
      );
    for (const type of ["deviceCode", "device_code"])
      expect(safeEventSummary({ type, userCode: "SYNTHETIC" })).toBe(
        "device_code: provider verification code shown",
      );
    expect(
      safeEventSummary({ type: "prompt", prompt: { type: "secret", value: "synthetic-value" } }),
    ).toBe("prompt: secret");
    expect(safeEventSummary({ type: "prompt", promptType: "manual_code" })).toBe(
      "prompt: manual_code",
    );
    expect(safeEventSummary({ type: "prompt" })).toBe("prompt: input");
    expect(safeEventSummary({ type: "progress", message: "Waiting" })).toBe("progress: Waiting");
    expect(safeEventSummary({ type: "complete" })).toBe("complete");
    expect(safeEventSummary({})).toBe("auth");
  });
});
