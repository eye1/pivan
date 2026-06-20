import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/store";
import { defaultPiModelSet, defaultPiThinkingLevelSet } from "../store/slices/uiPrefsSlice";
import {
  selectDefaultPiModel,
  selectDefaultPiModelLabel,
  selectDefaultPiThinkingLevel,
  selectDefaultPiThinkingLevelLabel,
} from "../store/selectors/uiPrefsSelectors";

describe("uiPrefsSelectors — default Pi model", () => {
  it("returns the Pi default label when no GUI-local default is set", () => {
    const store = createTestStore();

    expect(selectDefaultPiModel(store.getState())).toBeNull();
    expect(selectDefaultPiModelLabel(store.getState())).toBe("Use Pi default");
  });

  it("returns the persisted model and provider/model label", () => {
    const store = createTestStore();
    store.dispatch(defaultPiModelSet({ provider: "openai", id: "gpt-5" }));

    expect(selectDefaultPiModel(store.getState())).toEqual({ provider: "openai", id: "gpt-5" });
    expect(selectDefaultPiModelLabel(store.getState())).toBe("openai/gpt-5");
  });
});

describe("uiPrefsSelectors — default Pi thinking level", () => {
  it("returns the Pi default label when no GUI-local default is set", () => {
    const store = createTestStore();

    expect(selectDefaultPiThinkingLevel(store.getState())).toBeNull();
    expect(selectDefaultPiThinkingLevelLabel(store.getState())).toBe("Use Pi default");
  });

  it("returns the persisted thinking level and label", () => {
    const store = createTestStore();
    store.dispatch(defaultPiThinkingLevelSet("high"));

    expect(selectDefaultPiThinkingLevel(store.getState())).toBe("high");
    expect(selectDefaultPiThinkingLevelLabel(store.getState())).toBe("high");
  });
});
