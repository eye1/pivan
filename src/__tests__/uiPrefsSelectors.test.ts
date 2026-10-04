import { describe, expect, it } from "vitest";
import { createTestStore } from "./factories/store";
import {
  defaultKanbanDeployReleaseGateSet,
  defaultKanbanQaSmokeGateSet,
  defaultKanbanReviewPrGateSet,
  defaultPiModelSet,
  defaultPiThinkingLevelSet,
} from "../store/slices/uiPrefsSlice";
import {
  selectDefaultKanbanDeployReleaseGate,
  selectDefaultKanbanQaSmokeGate,
  selectDefaultKanbanReviewPrGate,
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

describe("uiPrefsSelectors — default Kanban Start HITL gates", () => {
  it("returns false (no defaults) for a fresh store", () => {
    const store = createTestStore();

    expect(selectDefaultKanbanQaSmokeGate(store.getState())).toBe(false);
    expect(selectDefaultKanbanReviewPrGate(store.getState())).toBe(false);
    expect(selectDefaultKanbanDeployReleaseGate(store.getState())).toBe(false);
  });

  it("returns the persisted QA smoke gate default", () => {
    const store = createTestStore();
    store.dispatch(defaultKanbanQaSmokeGateSet(true));

    expect(selectDefaultKanbanQaSmokeGate(store.getState())).toBe(true);
    expect(selectDefaultKanbanReviewPrGate(store.getState())).toBe(false);
  });

  it("returns the persisted Review/PR gate default", () => {
    const store = createTestStore();
    store.dispatch(defaultKanbanReviewPrGateSet(true));

    expect(selectDefaultKanbanReviewPrGate(store.getState())).toBe(true);
    expect(selectDefaultKanbanQaSmokeGate(store.getState())).toBe(false);
  });

  it("returns all defaults when all are set", () => {
    const store = createTestStore();
    store.dispatch(defaultKanbanQaSmokeGateSet(true));
    store.dispatch(defaultKanbanReviewPrGateSet(true));
    store.dispatch(defaultKanbanDeployReleaseGateSet(true));

    expect(selectDefaultKanbanQaSmokeGate(store.getState())).toBe(true);
    expect(selectDefaultKanbanReviewPrGate(store.getState())).toBe(true);
    expect(selectDefaultKanbanDeployReleaseGate(store.getState())).toBe(true);
  });
});
