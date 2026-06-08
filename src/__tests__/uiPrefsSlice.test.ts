import { describe, it, expect, vi, beforeEach } from "vitest";
import { uiPrefsSlice, userCockpitShown, userCockpitHidden } from "../store/slices/uiPrefsSlice";
import type { UiPrefsState } from "../store/slices/uiPrefsSlice";

const { reducer, actions } = uiPrefsSlice;

// Mock localStorage since the slice reads/writes from it
const storage: Record<string, string> = {};

beforeEach(() => {
  Object.keys(storage).forEach((k) => delete storage[k]);
  vi.stubGlobal("localStorage", {
    getItem: vi.fn((key: string) => storage[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      storage[key] = value;
    }),
    removeItem: vi.fn(),
  });
});

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — initial state", () => {
  it("has sensible defaults", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.sidebarView).toBe("tasks");
    expect(state.sidebarWidth).toBe(310);
    expect(state.piPanelHeight).toBe(260);
    expect(state.hideDone).toBe(false);
    expect(state.isCockpitRailExpanded).toBe(true);
    expect(state.activeCockpitRailPanel).toBe("general");
    expect(state.sidebarHidden).toBe(false);
    expect(state.cockpitRailWidth).toBe(280);
    expect(state.cockpitVisible).toBe(false);
    expect(state.recentsPickerVisible).toBe(false);
    expect(state.aiMessagesPickerVisible).toBe(false);
    expect(state.aiMessagesPickerIncludeThinking).toBe(false);
    expect(state.autoCommitEnabled).toBe(false);
    expect(state.workspaceError).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// sidebarViewChanged
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — sidebarViewChanged", () => {
  it("changes sidebar view", () => {
    const state = reducer(undefined, actions.sidebarViewChanged("project"));
    expect(state.sidebarView).toBe("project");
  });
});

// ---------------------------------------------------------------------------
// sidebarWidthChanged
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — sidebarWidthChanged", () => {
  it("updates sidebar width and persists", () => {
    const state = reducer(undefined, actions.sidebarWidthChanged(400));
    expect(state.sidebarWidth).toBe(400);
    expect(localStorage.setItem).toHaveBeenCalledWith("repohub-gui.sidebar-width", "400");
  });
});

// ---------------------------------------------------------------------------
// piPanelHeightChanged
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — piPanelHeightChanged", () => {
  it("updates Pi panel height and persists", () => {
    const state = reducer(undefined, actions.piPanelHeightChanged(350));
    expect(state.piPanelHeight).toBe(350);
    expect(localStorage.setItem).toHaveBeenCalledWith("repohub-gui.pi-panel-height", "350");
  });
});

// ---------------------------------------------------------------------------
// hideDoneToggled
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — hideDoneToggled", () => {
  it("toggles from false to true", () => {
    const state = reducer(undefined, actions.hideDoneToggled());
    expect(state.hideDone).toBe(true);
  });

  it("toggles from true to false", () => {
    const prev: UiPrefsState = {
      sidebarView: "tasks",
      sidebarWidth: 310,
      piPanelHeight: 260,
      hideDone: true,
      isCockpitRailExpanded: true,
      activeCockpitRailPanel: "checklist",
      sidebarHidden: false,
      cockpitRailWidth: 280,
      cockpitVisible: false,
      recentsPickerVisible: false,
      aiMessagesPickerVisible: false,
      aiMessagesPickerIncludeThinking: false,
      autoCommitEnabled: false,
      notifications: [],
      workspaceError: null,
    };
    const state = reducer(prev, actions.hideDoneToggled());
    expect(state.hideDone).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// cockpitRailExpandedSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — cockpitRailExpandedSet", () => {
  it("sets expanded state", () => {
    const state = reducer(undefined, actions.cockpitRailExpandedSet(false));
    expect(state.isCockpitRailExpanded).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// cockpitRailPanelSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — cockpitRailPanelSet", () => {
  it("switches active panel", () => {
    const state = reducer(undefined, actions.cockpitRailPanelSet("diff"));
    expect(state.activeCockpitRailPanel).toBe("diff");
  });
});

// ---------------------------------------------------------------------------
// sidebarHiddenSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — sidebarHiddenSet", () => {
  it("hides sidebar and persists", () => {
    const state = reducer(undefined, actions.sidebarHiddenSet(true));
    expect(state.sidebarHidden).toBe(true);
    expect(localStorage.setItem).toHaveBeenCalledWith("repohub-gui.sidebar-hidden", "true");
  });
});

// ---------------------------------------------------------------------------
// cockpitRailWidthChanged
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — cockpitRailWidthChanged", () => {
  it("updates cockpit rail width and persists", () => {
    const state = reducer(undefined, actions.cockpitRailWidthChanged(320));
    expect(state.cockpitRailWidth).toBe(320);
    expect(localStorage.setItem).toHaveBeenCalledWith("repohub-gui.cockpit-rail-width", "320");
  });
});

// ---------------------------------------------------------------------------
// cockpitShown / cockpitHidden
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — cockpit visibility", () => {
  it("cockpitShown sets visible to true", () => {
    const state = reducer(undefined, userCockpitShown());
    expect(state.cockpitVisible).toBe(true);
  });

  it("cockpitHidden sets visible to false", () => {
    const prev: UiPrefsState = {
      sidebarView: "tasks",
      sidebarWidth: 310,
      piPanelHeight: 260,
      hideDone: false,
      isCockpitRailExpanded: true,
      activeCockpitRailPanel: "checklist",
      sidebarHidden: false,
      cockpitRailWidth: 280,
      cockpitVisible: true,
      recentsPickerVisible: false,
      aiMessagesPickerVisible: false,
      aiMessagesPickerIncludeThinking: false,
      autoCommitEnabled: false,
      notifications: [],
      workspaceError: null,
    };
    const state = reducer(prev, userCockpitHidden());
    expect(state.cockpitVisible).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// AI messages picker
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — AI messages picker", () => {
  it("opens assistant-only by default", () => {
    const prev = reducer(undefined, actions.aiMessagesPickerThinkingToggled());
    expect(prev.aiMessagesPickerIncludeThinking).toBe(true);

    const state = reducer(prev, actions.aiMessagesPickerShown());

    expect(state.aiMessagesPickerVisible).toBe(true);
    expect(state.aiMessagesPickerIncludeThinking).toBe(false);
  });

  it("toggles thinking visibility while picker is open", () => {
    const open = reducer(undefined, actions.aiMessagesPickerShown());
    const withThinking = reducer(open, actions.aiMessagesPickerThinkingToggled());
    const assistantOnly = reducer(withThinking, actions.aiMessagesPickerThinkingToggled());

    expect(withThinking.aiMessagesPickerIncludeThinking).toBe(true);
    expect(assistantOnly.aiMessagesPickerIncludeThinking).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// autoCommitSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — autoCommitSet", () => {
  it("enables auto commit and persists GUI-owned preference", () => {
    const state = reducer(undefined, actions.autoCommitSet(true));
    expect(state.autoCommitEnabled).toBe(true);
    expect(localStorage.setItem).toHaveBeenCalledWith("repohub-gui.auto-commit-enabled", "true");
  });
});

// ---------------------------------------------------------------------------
// workspaceErrorSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — workspaceErrorSet", () => {
  it("sets an error message", () => {
    const state = reducer(undefined, actions.workspaceErrorSet("404: Not Found"));
    expect(state.workspaceError).toBe("404: Not Found");
  });

  it("clears the error", () => {
    const prev: UiPrefsState = {
      sidebarView: "tasks",
      sidebarWidth: 310,
      piPanelHeight: 260,
      hideDone: false,
      isCockpitRailExpanded: true,
      activeCockpitRailPanel: "checklist",
      sidebarHidden: false,
      cockpitRailWidth: 280,
      cockpitVisible: false,
      recentsPickerVisible: false,
      aiMessagesPickerVisible: false,
      aiMessagesPickerIncludeThinking: false,
      autoCommitEnabled: false,
      notifications: [],
      workspaceError: "stale error",
    };
    const state = reducer(prev, actions.workspaceErrorSet(null));
    expect(state.workspaceError).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// extraReducers
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — extraReducers", () => {
  it("selection/taskOpened resets sidebarView to tasks", () => {
    const prev = reducer(undefined, actions.sidebarViewChanged("project"));
    const state = reducer(prev, { type: "selection/taskOpened" });
    expect(state.sidebarView).toBe("tasks");
  });
});
