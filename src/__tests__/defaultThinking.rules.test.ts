import { describe, expect, it } from "vitest";
import { defaultThinkingPreview } from "../features/preferences/domain/defaultThinking";

const model = { provider: "example", id: "model" };
const otherProvider = { ...model, provider: "other", thinkingLevels: ["high"] };

describe("default thinking preview", () => {
  it.each([
    {
      name: "exact metadata",
      models: [{ ...model, thinkingLevels: ["off", "high"] }],
      levels: ["off", "high"],
    },
    { name: "explicitly non-reasoning", models: [{ ...model, reasoning: false }], levels: ["off"] },
    { name: "missing capabilities", models: [model], levels: null },
    { name: "matching ID from a different provider", models: [otherProvider], levels: null },
  ])("handles $name", ({ models, levels }) => {
    expect(defaultThinkingPreview(models, model)).toMatchObject({
      exact: levels !== null,
      levels: levels ?? [],
    });
  });

  it("does not borrow choices when the default is unset", () => {
    expect(defaultThinkingPreview([otherProvider], null)).toMatchObject({
      exact: false,
      levels: [],
    });
  });
});
