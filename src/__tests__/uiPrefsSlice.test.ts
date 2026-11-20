import { describe, it, expect, vi, beforeEach } from "vitest";
import { uiPrefsSlice, userCockpitShown, userCockpitHidden } from "../store/slices/uiPrefsSlice";
import { workspaceLoaded, summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./test-utils";

type UiPrefsState = ReturnType<typeof uiPrefsSlice.reducer>;

const { reducer, actions } = uiPrefsSlice;

function makeUiPrefsState(overrides: Partial<UiPrefsState> = {}): UiPrefsState {
  return {
    cleanup: uiPrefsSlice.getInitialState().cleanup,
    claudeCode: uiPrefsSlice.getInitialState().claudeCode,
    workspaceAutoSync: { root: null, value: null, requestId: null, applying: false, error: null },
    memoryIndicatorVisible: true,
    sidebarView: "tasks",
    filesSubtab: "workspace",
    fileBrowserIntentGeneration: 0,
    fileBrowserRevealRevision: 0,
    gitRepositoryReveal: null,
    sidebarWidth: 310,
    hideDone: false,
    activeCockpitRailPanel: "checklist",
    cockpitPanelIntentGeneration: 0,
    sidebarHidden: false,
    defaultPiModel: null,
    defaultPiThinkingLevel: null,
    cockpitVisible: false,
    recentsPickerVisible: false,
    appSettingsSection: null,
    cockpitAiActivityEnabledCategories: {
      assistant: true,
      thinking: false,
      operator: false,
    },
    cockpitDiffFilters: { worktree: true, scratch: false, taskHarness: false },
    cockpitAiSelection: null,
    cockpitAiToolGroups: { read: false, write: false, other: false },
    smokeScreenshotBySession: {},
    notifications: [],
    workspaceError: null,
    defaultKanbanQaSmokeGate: false,
    defaultKanbanReviewPrGate: false,
    defaultKanbanDeployReleaseGate: false,
    kanbanDetailTarget: null,
    kanbanStayInKanbanByWorkspace: {},
    newSessionEpic: null,
    guidedCreateAutostart: false,
    ...overrides,
  };
}

// Mock localStorage since the slice reads/writes from it
const storage: Record<string, string> = {};

beforeEach(() => {
  Object.keys(storage).forEach((k) => delete storage[k]);
  vi.stubGlobal("localStorage", {
    getItem: vi.fn((key: string) => storage[key] ?? null),
    setItem: vi.fn((key: string, value: string) => {
      storage[key] = value;
    }),
    removeItem: vi.fn((key: string) => {
      delete storage[key];
    }),
  });
});

describe("fresh Sidebar initialization", () => {
  it.each([true, false])("honors saved hidden=%s without persisting the view", async (hidden) => {
    storage["pivan.sidebar-hidden"] = JSON.stringify(hidden);
    storage["pivan.sidebar-view"] = '"tasks"';
    vi.resetModules();
    const { uiPrefsSlice: freshSlice } = await import("../store/slices/uiPrefsSlice");
    const initial = freshSlice.reducer(undefined, { type: "@@INIT" });
    expect(initial.sidebarView).toBe("pi-sessions");
    expect(initial.sidebarHidden).toBe(hidden);
    const changed = freshSlice.reducer(initial, freshSlice.actions.sidebarViewChanged("diff"));
    expect(changed.sidebarView).toBe("diff");
    expect(storage["pivan.sidebar-view"]).toBe('"tasks"');
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
});

describe("Diff categories", () => {
  it("allows all off, never persists, and resets at new store startup", () => {
    let state = reducer(undefined, { type: "@@INIT" });
    expect(state.cockpitDiffFilters).toEqual({
      worktree: true,
      scratch: false,
      taskHarness: false,
    });
    state = reducer(state, actions.cockpitDiffCategoryToggled("worktree"));
    expect(state.cockpitDiffFilters).toEqual({
      worktree: false,
      scratch: false,
      taskHarness: false,
    });
    state = reducer(state, actions.cockpitDiffCategoryToggled("scratch"));
    expect(state.cockpitDiffFilters.scratch).toBe(true);
    expect(reducer(undefined, { type: "@@INIT" }).cockpitDiffFilters).toEqual({
      worktree: true,
      scratch: false,
      taskHarness: false,
    });
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });
});

describe("Kanban Details intent", () => {
  const target = { workspaceRoot: "/ws", taskPath: "/ws/task-a" };

  it("starts closed, replaces and closes without persisting navigation", () => {
    let state = reducer(undefined, { type: "@@INIT" });
    expect(state.kanbanDetailTarget).toBeNull();
    state = reducer(state, actions.kanbanDetailOpened(target));
    expect(state.kanbanDetailTarget).toEqual(target);
    state = reducer(state, actions.kanbanDetailOpened({ ...target, taskPath: "/ws/task-b" }));
    expect(state.kanbanDetailTarget?.taskPath).toBe("/ws/task-b");
    expect(reducer(undefined, { type: "@@INIT" }).kanbanDetailTarget).toBeNull();
    state = reducer(state, actions.kanbanDetailClosed());
    expect(state.kanbanDetailTarget).toBeNull();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it.each([workspaceLoaded, summaryRefreshed])(
    "invalidates only authoritative foreign roots (%s)",
    (fact) => {
      const opened = reducer(undefined, actions.kanbanDetailOpened(target));
      expect(reducer(opened, fact(makeWorkspaceSummary())).kanbanDetailTarget).toEqual(target);
      expect(
        reducer(opened, fact(makeWorkspaceSummary({ root: "/other" }))).kanbanDetailTarget,
      ).toBeNull();
      expect(reducer(opened, { type: "workspace/refreshStarted" }).kanbanDetailTarget).toEqual(
        target,
      );
      expect(reducer(opened, userCockpitShown()).kanbanDetailTarget).toEqual(target);
    },
  );
});

describe("Memory indicator visibility", () => {
  const key = "pivan.memory-indicator-visible";

  it.each([undefined, "invalid", "null", '"false"', "0", "[]", "{}", "true"])(
    "defaults shown for absent, malformed or non-boolean hidden choice %s",
    (raw) => {
      if (raw !== undefined) storage[key] = raw;
      expect(reducer(undefined, { type: "@@INIT" }).memoryIndicatorVisible).toBe(true);
      expect(storage[key]).toBe(raw);
    },
  );

  it("persists only the boolean and hydrates saved false in each fresh store", () => {
    let state = reducer(undefined, { type: "@@INIT" });
    state = reducer(state, actions.memoryIndicatorVisibleSet(false));
    expect(state.memoryIndicatorVisible).toBe(false);
    expect(storage[key]).toBe("false");
    expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith(key, "false");
    expect(reducer(undefined, { type: "@@INIT" }).memoryIndicatorVisible).toBe(false);
    state = reducer(state, actions.memoryIndicatorVisibleSet(true));
    expect(state.memoryIndicatorVisible).toBe(true);
    expect(reducer(undefined, { type: "@@INIT" }).memoryIndicatorVisible).toBe(true);
  });

  it("defaults shown on read failure and keeps in-memory changes on write failure", () => {
    vi.mocked(localStorage.getItem).mockImplementation(() => {
      throw new Error("denied");
    });
    vi.mocked(localStorage.setItem).mockImplementation(() => {
      throw new Error("quota");
    });
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.memoryIndicatorVisible).toBe(true);
    expect(reducer(state, actions.memoryIndicatorVisibleSet(false)).memoryIndicatorVisible).toBe(
      false,
    );
  });
});

describe("Files session-only intent", () => {
  it("defaults to Workspace without reading or persisting subtab intent", () => {
    storage["pivan.files-subtab"] = '"sources"';
    let state = reducer(undefined, { type: "@@INIT" });
    expect(state.sidebarView).toBe("pi-sessions");
    expect(state.filesSubtab).toBe("workspace");
    vi.mocked(localStorage.getItem).mockClear();
    state = reducer(state, actions.filesSubtabChanged("sources"));
    state = reducer(state, actions.sidebarViewChanged("diff"));
    state = reducer(state, actions.sidebarViewChanged("project"));
    state = reducer(state, workspaceLoaded(makeWorkspaceSummary()));
    expect(state.filesSubtab).toBe("sources");
    expect(localStorage.getItem).not.toHaveBeenCalled();
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(reducer(undefined, { type: "@@INIT" }).filesSubtab).toBe("workspace");
    expect(reducer(state, actions.workspaceBrowserRevealed())).toMatchObject({
      sidebarView: "project",
      filesSubtab: "workspace",
    });
  });
});

describe("Git repository reveal intent", () => {
  const target = {
    workspaceRoot: "/ws",
    taskPath: "/ws/epics/E0001-test/T0001-task",
    repoRoot: "/worktrees/a path",
  };

  it("atomically shows Diff with a repeat pulse, cancels delayed tree intent and never persists a request", () => {
    const initial = makeUiPrefsState({ sidebarHidden: true, sidebarView: "project" });
    const first = reducer(initial, actions.gitRepositoryRevealed(target));
    expect(first).toMatchObject({
      sidebarHidden: false,
      sidebarView: "diff",
      gitRepositoryReveal: { ...target, revision: 1 },
    });
    const repeated = reducer(first, actions.gitRepositoryRevealed(target));
    expect(repeated.gitRepositoryReveal?.revision).toBe(2);
    expect(repeated.fileBrowserIntentGeneration).toBe(2);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(reducer(undefined, { type: "@@INIT" }).gitRepositoryReveal).toBeNull();
  });

  it.each([
    actions.sidebarViewChanged("diff"),
    actions.filesSubtabChanged("sources"),
    actions.sidebarHiddenSet(true),
    actions.fileBrowserRevealRequested(),
    actions.fileBrowserDirectoryRevealed("sources"),
    actions.workspaceBrowserRevealed(),
    { type: "selection/taskOpened" },
    workspaceLoaded(makeWorkspaceSummary({ root: "/another" })),
    summaryRefreshed(makeWorkspaceSummary({ root: "/another" })),
    actions.gitRepositoryRevealDismissed({ taskPath: target.taskPath }),
  ])("invalidates a pending request on superseding %s", (event) => {
    const state = reducer(makeUiPrefsState(), actions.gitRepositoryRevealed(target));
    expect(reducer(state, event).gitRepositoryReveal).toBeNull();
  });

  it("retains request identity on same-workspace facts and unrelated task teardown", () => {
    let state = reducer(makeUiPrefsState(), actions.gitRepositoryRevealed(target));
    state = reducer(state, workspaceLoaded(makeWorkspaceSummary({ root: "/ws" })));
    state = reducer(state, actions.gitRepositoryRevealDismissed({ taskPath: "/different-task" }));
    expect(state.gitRepositoryReveal).toMatchObject(target);
    expect(state.sidebarView).toBe("diff");
  });
});

describe("New AI Session epic persistence", () => {
  const preference = { workspaceRoot: "/workspace-a", epicId: "E0001" };
  const key = "pivan.new-session-epic";

  it.each([
    undefined,
    "invalid",
    "null",
    '"epic"',
    "1",
    "[]",
    "{}",
    "[{}]",
    '{"workspaceRoot":1,"epicId":"E0001"}',
    '{"workspaceRoot":"/a","epicId":false}',
    '{"workspaceRoot":" ","epicId":"E0001"}',
    '{"workspaceRoot":"/a","epicId":""}',
    '{"workspaceRoot":"/a","epicId":"E0001","version":99}',
  ])("rejects absent/malformed/unsupported preference %s without altering bytes", (raw) => {
    if (raw !== undefined) storage[key] = raw;
    expect(reducer(undefined, { type: "@@INIT" }).newSessionEpic).toBeNull();
    expect(storage[key]).toBe(raw);
  });

  it.each([workspaceLoaded, summaryRefreshed])(
    "invalidates on authoritative %s root mismatch",
    (event) => {
      let state = reducer(undefined, actions.newSessionEpicChosen(preference));
      expect(reducer(undefined, { type: "@@INIT" }).newSessionEpic).toEqual(preference);
      state = reducer(state, event(makeWorkspaceSummary({ root: preference.workspaceRoot })));
      expect(state.newSessionEpic).toEqual(preference);
      expect(storage[key]).toBe(JSON.stringify(preference));
      state = reducer(state, event(makeWorkspaceSummary({ root: "/workspace-b" })));
      expect(state.newSessionEpic).toBeNull();
      expect(storage[key]).toBeUndefined();
      expect(
        reducer(undefined, event(makeWorkspaceSummary({ root: preference.workspaceRoot })))
          .newSessionEpic,
      ).toBeNull();
    },
  );

  it("waits for initial root and retains memory on failed switching", () => {
    storage[key] = JSON.stringify(preference);
    let state = reducer(undefined, { type: "@@INIT" });
    state = reducer(state, { type: "workspace/hydrateSelectedWorkspace/pending" });
    state = reducer(state, { type: "workspace/hydrateSelectedWorkspace/rejected" });
    state = reducer(state, actions.workspaceErrorSet("switch failed"));
    expect(state.newSessionEpic).toEqual(preference);
    expect(storage[key]).toBe(JSON.stringify(preference));
  });

  it("defaults blank for absent or denied storage and keeps writes session-local", () => {
    vi.stubGlobal("localStorage", undefined);
    expect(reducer(undefined, { type: "@@INIT" }).newSessionEpic).toBeNull();
    expect(reducer(undefined, actions.newSessionEpicChosen(preference)).newSessionEpic).toEqual(
      preference,
    );
    vi.stubGlobal("localStorage", {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    });
    const state = reducer(undefined, actions.newSessionEpicChosen(preference));
    expect(state.newSessionEpic).toEqual(preference);
    expect(reducer(undefined, { type: "@@INIT" }).newSessionEpic).toBeNull();
    expect(
      reducer(state, workspaceLoaded(makeWorkspaceSummary({ root: "/workspace-b" })))
        .newSessionEpic,
    ).toBeNull();
  });
});

describe("guided Create autostart persistence", () => {
  it.each([true, false])("restores an explicit %s in fresh state", (enabled) => {
    const state = reducer(undefined, actions.guidedCreateAutostartChosen(enabled));
    expect(state.guidedCreateAutostart).toBe(enabled);
    expect(storage["pivan.guided-create-autostart"]).toBe(JSON.stringify(enabled));
    expect(reducer(undefined, { type: "@@INIT" }).guidedCreateAutostart).toBe(enabled);
  });

  it.each([undefined, "invalid", "null", '"true"', "1", "0", "[]", "{}", "[true]"])(
    "does not enable autostart for stored %s",
    (raw) => {
      if (raw !== undefined) storage["pivan.guided-create-autostart"] = raw;
      expect(reducer(undefined, { type: "@@INIT" }).guidedCreateAutostart).toBe(false);
    },
  );

  it("defaults off when storage cannot be read", () => {
    vi.mocked(localStorage.getItem).mockImplementation(() => {
      throw new Error("Storage unavailable");
    });
    expect(reducer(undefined, { type: "@@INIT" }).guidedCreateAutostart).toBe(false);
  });

  it("keeps explicit choices session-local when storage cannot be written", () => {
    vi.mocked(localStorage.setItem).mockImplementation(() => {
      throw new Error("Quota exceeded");
    });
    const enabled = reducer(undefined, actions.guidedCreateAutostartChosen(true));
    expect(enabled.guidedCreateAutostart).toBe(true);
    expect(reducer(enabled, actions.guidedCreateAutostartChosen(false)).guidedCreateAutostart).toBe(
      false,
    );
    expect(reducer(undefined, { type: "@@INIT" }).guidedCreateAutostart).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Initial state
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — initial state", () => {
  it("has sensible defaults", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.sidebarView).toBe("pi-sessions");
    expect(state.sidebarWidth).toBe(310);
    expect(state.hideDone).toBe(false);
    expect(state.activeCockpitRailPanel).toBe("session");
    expect(state.sidebarHidden).toBe(false);
    expect(state.defaultPiModel).toBeNull();
    expect(state.cockpitVisible).toBe(false);
    expect(state.recentsPickerVisible).toBe(false);
    expect(state.cockpitAiActivityEnabledCategories).toEqual({
      assistant: true,
      thinking: false,
      operator: false,
    });
    expect(state.workspaceError).toBeNull();
    expect(state.defaultKanbanQaSmokeGate).toBe(false);
    expect(state.defaultKanbanReviewPrGate).toBe(false);
    expect(state.defaultKanbanDeployReleaseGate).toBe(false);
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
    expect(localStorage.setItem).toHaveBeenCalledWith("pivan.sidebar-width", "400");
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
    const prev = makeUiPrefsState({ hideDone: true });
    const state = reducer(prev, actions.hideDoneToggled());
    expect(state.hideDone).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// cockpitRailPanelSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — cockpitRailPanelSet", () => {
  it("switches active cockpit tab", () => {
    const state = reducer(undefined, actions.cockpitRailPanelSet("diff"));
    expect(state.activeCockpitRailPanel).toBe("diff");
  });

  it("switches to the Session cockpit tab", () => {
    const state = reducer(undefined, actions.cockpitRailPanelSet("session"));
    expect(state.activeCockpitRailPanel).toBe("session");
  });
});

// ---------------------------------------------------------------------------
// sidebarHiddenSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — sidebarHiddenSet", () => {
  it("hides sidebar and persists", () => {
    const state = reducer(undefined, actions.sidebarHiddenSet(true));
    expect(state.sidebarHidden).toBe(true);
    expect(localStorage.setItem).toHaveBeenCalledWith("pivan.sidebar-hidden", "true");
  });
});

// ---------------------------------------------------------------------------
// defaultPiModelSet / defaultPiModelCleared
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — default Pi model", () => {
  it("sets and persists the GUI-local default model", () => {
    const state = reducer(
      undefined,
      actions.defaultPiModelSet({ provider: "openai", id: "gpt-5" }),
    );

    expect(state.defaultPiModel).toEqual({ provider: "openai", id: "gpt-5" });
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "pivan.default-pi-model",
      JSON.stringify({ provider: "openai", id: "gpt-5" }),
    );
  });

  it("clears and persists the Pi default fallback", () => {
    const prev = makeUiPrefsState({ defaultPiModel: { provider: "openai", id: "gpt-5" } });
    const state = reducer(prev, actions.defaultPiModelCleared());

    expect(state.defaultPiModel).toBeNull();
    expect(localStorage.setItem).toHaveBeenCalledWith("pivan.default-pi-model", "null");
  });
});

// ---------------------------------------------------------------------------
// defaultPiThinkingLevelSet / defaultPiThinkingLevelCleared
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — default Pi thinking level", () => {
  it("initial state is null (Use Pi default)", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.defaultPiThinkingLevel).toBeNull();
  });

  it("sets and persists the GUI-local default thinking level", () => {
    const state = reducer(undefined, actions.defaultPiThinkingLevelSet("high"));

    expect(state.defaultPiThinkingLevel).toBe("high");
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "pivan.default-pi-thinking-level",
      JSON.stringify("high"),
    );
  });

  it("clears and persists the Pi default fallback", () => {
    const prev = makeUiPrefsState({ defaultPiThinkingLevel: "high" });
    const state = reducer(prev, actions.defaultPiThinkingLevelCleared());

    expect(state.defaultPiThinkingLevel).toBeNull();
    expect(localStorage.setItem).toHaveBeenCalledWith("pivan.default-pi-thinking-level", "null");
  });
});

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// cockpitShown / cockpitHidden
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — cockpit visibility", () => {
  it("cockpitShown sets visible to true", () => {
    const state = reducer(undefined, userCockpitShown());
    expect(state.cockpitVisible).toBe(true);
  });

  it("cockpitHidden sets visible to false", () => {
    const prev = makeUiPrefsState({ cockpitVisible: true });
    const state = reducer(prev, userCockpitHidden());
    expect(state.cockpitVisible).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// AI messages picker
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — Latest AI category filters", () => {
  it("remembers user-selected categories for the app session without persisting", () => {
    const withThinking = reducer(
      undefined,
      actions.cockpitAiActivityCategoryEnabledSet({ category: "thinking", enabled: true }),
    );
    const withTools = reducer(
      withThinking,
      actions.cockpitAiToolGroupEnabledSet({ group: "other", enabled: true }),
    );
    const assistantOff = reducer(
      withTools,
      actions.cockpitAiActivityCategoryEnabledSet({ category: "assistant", enabled: false }),
    );

    expect(assistantOff.cockpitAiActivityEnabledCategories).toEqual({
      assistant: false,
      thinking: true,
      operator: false,
    });
    expect(assistantOff.cockpitAiToolGroups).toEqual({ read: false, write: false, other: true });
    expect(localStorage.setItem).not.toHaveBeenCalledWith(
      expect.stringContaining("cockpit-ai"),
      expect.anything(),
    );
  });

  it("keeps at least one Latest AI category enabled", () => {
    const assistantOnly = makeUiPrefsState({
      cockpitAiActivityEnabledCategories: {
        assistant: true,
        thinking: false,
        operator: false,
      },
    });
    const state = reducer(
      assistantOnly,
      actions.cockpitAiActivityCategoryEnabledSet({ category: "assistant", enabled: false }),
    );

    expect(state.cockpitAiActivityEnabledCategories).toEqual({
      assistant: true,
      thinking: false,
      operator: false,
    });
  });

  it("allows operator-only filtering, resets the pin on explicit changes and rejects disabling the last category", () => {
    const pinned = makeUiPrefsState({
      cockpitAiSelection: { sessionId: "s", sessionPath: null, itemId: "assistant:first" },
    });
    const withOperator = reducer(
      pinned,
      actions.cockpitAiActivityCategoryEnabledSet({ category: "operator", enabled: true }),
    );
    expect(withOperator.cockpitAiSelection).toBeNull();
    const operatorOnly = reducer(
      withOperator,
      actions.cockpitAiActivityCategoryEnabledSet({ category: "assistant", enabled: false }),
    );
    expect(operatorOnly.cockpitAiActivityEnabledCategories).toEqual({
      assistant: false,
      thinking: false,
      operator: true,
    });
    const stillPinned = { ...operatorOnly, cockpitAiSelection: pinned.cockpitAiSelection };
    expect(
      reducer(
        stillPinned,
        actions.cockpitAiActivityCategoryEnabledSet({ category: "operator", enabled: false }),
      ),
    ).toEqual(stillPinned);
    expect(localStorage.setItem).not.toHaveBeenCalled();
    expect(reducer(undefined, { type: "@@INIT" }).cockpitAiActivityEnabledCategories.operator).toBe(
      false,
    );
  });
});

describe("uiPrefsSlice — Debug tool types", () => {
  it("starts with Assistant only and every tool type off, without persistence", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.cockpitAiToolGroups).toEqual({ read: false, write: false, other: false });
    expect(state.cockpitAiActivityEnabledCategories).toEqual({
      assistant: true,
      thinking: false,
      operator: false,
    });
  });

  it("toggles tool types independently and resets the pin", () => {
    const pinned = makeUiPrefsState({
      cockpitAiSelection: { sessionId: "s", sessionPath: null, itemId: "tool:x" },
    });
    let state = reducer(
      pinned,
      actions.cockpitAiToolGroupEnabledSet({ group: "read", enabled: true }),
    );
    expect(state.cockpitAiSelection).toBeNull();
    state = reducer(state, actions.cockpitAiToolGroupEnabledSet({ group: "write", enabled: true }));
    state = reducer(state, actions.cockpitAiToolGroupEnabledSet({ group: "read", enabled: false }));
    expect(state.cockpitAiToolGroups).toEqual({ read: false, write: true, other: false });
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it("keeps at least one filter enabled across categories and tool types", () => {
    const toolOnly = makeUiPrefsState({
      cockpitAiActivityEnabledCategories: { assistant: false, thinking: false, operator: false },
      cockpitAiToolGroups: { read: false, write: true, other: false },
    });
    expect(
      reducer(toolOnly, actions.cockpitAiToolGroupEnabledSet({ group: "write", enabled: false })),
    ).toEqual(toolOnly);
    const withAssistant = reducer(
      toolOnly,
      actions.cockpitAiActivityCategoryEnabledSet({ category: "assistant", enabled: true }),
    );
    const noTools = reducer(
      withAssistant,
      actions.cockpitAiToolGroupEnabledSet({ group: "write", enabled: false }),
    );
    expect(noTools.cockpitAiToolGroups.write).toBe(false);
    expect(
      reducer(
        noTools,
        actions.cockpitAiActivityCategoryEnabledSet({ category: "assistant", enabled: false }),
      ),
    ).toEqual(noTools);
  });

  it("enables only the inspected tool's type", () => {
    const state = reducer(
      makeUiPrefsState(),
      actions.cockpitAiToolInspected({
        sessionId: "s",
        sessionPath: null,
        toolId: "x",
        toolGroup: "write",
      }),
    );
    expect(state.cockpitAiToolGroups).toEqual({ read: false, write: true, other: false });
    expect(state.cockpitAiActivityEnabledCategories.assistant).toBe(true);
    expect(state.cockpitAiSelection?.itemId).toBe("tool:x");
  });
});

// ---------------------------------------------------------------------------
// notifications
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — notifications", () => {
  it("stores low-severity auto-dismissing info notifications", () => {
    const state = reducer(
      undefined,
      actions.notificationPush({
        id: "n1",
        type: "info",
        message: "Pivan will retry automatically.",
        autoDismissMs: 8000,
      }),
    );

    expect(state.notifications).toEqual([
      {
        id: "n1",
        type: "info",
        message: "Pivan will retry automatically.",
        autoDismissMs: 8000,
      },
    ]);
  });

  it("updates an existing notification in place while preserving distinct warnings", () => {
    let state = reducer(
      undefined,
      actions.notificationPush({ id: "session-a", type: "warning", message: "Unavailable" }),
    );
    state = reducer(
      state,
      actions.notificationPush({
        id: "session-b",
        type: "warning",
        message: "Another session unavailable",
      }),
    );
    const latest = { id: "session-a", type: "error" as const, message: "Latest diagnostic" };
    state = reducer(state, actions.notificationPush(latest));
    state = reducer(state, actions.notificationPush(latest));
    expect(state.notifications).toEqual([
      latest,
      { id: "session-b", type: "warning", message: "Another session unavailable" },
    ]);
    expect(reducer(state, actions.notificationDismiss("session-a")).notifications).toEqual([
      { id: "session-b", type: "warning", message: "Another session unavailable" },
    ]);
  });

  it("dismisses notifications by id", () => {
    const prev = makeUiPrefsState({
      notifications: [
        { id: "n1", type: "info", message: "Retrying", autoDismissMs: 8000 },
        { id: "n2", type: "error", message: "Needs action" },
      ],
    });

    const state = reducer(prev, actions.notificationDismiss("n1"));

    expect(state.notifications).toEqual([{ id: "n2", type: "error", message: "Needs action" }]);
  });
});

// ---------------------------------------------------------------------------
// defaultKanbanQaSmokeGateSet / defaultKanbanReviewPrGateSet / defaultKanbanDeployReleaseGateSet
// ---------------------------------------------------------------------------

describe("uiPrefsSlice — Kanban Start HITL gate defaults", () => {
  it("initializes all gate defaults to false (autonomous by default)", () => {
    const state = reducer(undefined, { type: "@@INIT" });
    expect(state.defaultKanbanQaSmokeGate).toBe(false);
    expect(state.defaultKanbanReviewPrGate).toBe(false);
    expect(state.defaultKanbanDeployReleaseGate).toBe(false);
  });

  it("sets the QA manual smoke default and persists", () => {
    const state = reducer(undefined, actions.defaultKanbanQaSmokeGateSet(true));
    expect(state.defaultKanbanQaSmokeGate).toBe(true);
    expect(state.defaultKanbanReviewPrGate).toBe(false);
    expect(localStorage.setItem).toHaveBeenCalledWith("pivan.kanban-default-qa-smoke-gate", "true");
  });

  it("sets the Review/PR approval default and persists", () => {
    const state = reducer(undefined, actions.defaultKanbanReviewPrGateSet(true));
    expect(state.defaultKanbanReviewPrGate).toBe(true);
    expect(state.defaultKanbanQaSmokeGate).toBe(false);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "pivan.kanban-default-review-pr-gate",
      "true",
    );
  });

  it("sets the deploy/release approval default and persists", () => {
    const state = reducer(undefined, actions.defaultKanbanDeployReleaseGateSet(true));
    expect(state.defaultKanbanDeployReleaseGate).toBe(true);
    expect(state.defaultKanbanQaSmokeGate).toBe(false);
    expect(state.defaultKanbanReviewPrGate).toBe(false);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "pivan.kanban-default-deploy-release-gate",
      "true",
    );
  });

  it("clears each gate independently", () => {
    const prev = makeUiPrefsState({
      defaultKanbanQaSmokeGate: true,
      defaultKanbanReviewPrGate: true,
      defaultKanbanDeployReleaseGate: true,
    });
    const state = reducer(prev, actions.defaultKanbanQaSmokeGateSet(false));

    expect(state.defaultKanbanQaSmokeGate).toBe(false);
    expect(state.defaultKanbanReviewPrGate).toBe(true);
    expect(state.defaultKanbanDeployReleaseGate).toBe(true);
    expect(localStorage.setItem).toHaveBeenCalledWith(
      "pivan.kanban-default-qa-smoke-gate",
      "false",
    );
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
    const prev = makeUiPrefsState({ workspaceError: "stale error" });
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
