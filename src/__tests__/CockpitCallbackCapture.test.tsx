import { Provider } from "react-redux";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TaskCockpitPane } from "../features/cockpit/ui/TaskCockpitPane";
import { useCockpitAiMessageBrowser } from "../features/cockpit/hooks/useCockpitAiMessageBrowser";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { createTestStore, makeEpicSummary, makeWorkspaceSummary } from "./factories";
import { capturedBindings } from "./callbackCapture";
import { PiSessionShellContext } from "../features/session-launch/hooks/usePiSessionShell";
import { createPiSessionShellMock } from "./factories/piSessionShellMocks";

// Observe the real hook input without replacing its policy, callbacks or Redux reads.
vi.mock("../features/cockpit/hooks/useCockpitAiMessageBrowser", async (original) => {
  const actual =
    await original<typeof import("../features/cockpit/hooks/useCockpitAiMessageBrowser")>();
  return { ...actual, useCockpitAiMessageBrowser: vi.fn(actual.useCockpitAiMessageBrowser) };
});
// Native session portal is outside this catalog/category lifetime boundary.
vi.mock("../surfaces/PiSessionPanel", () => ({ PiSessionHarnessDock: () => null }));

function workspace(version: number) {
  return makeWorkspaceSummary({
    root: "/cockpit-capture-fixture",
    epics: [makeEpicSummary({ slug: `catalog-${version}` })],
  });
}

function latestCategoryChange() {
  const input = vi.mocked(useCockpitAiMessageBrowser).mock.calls.slice(-1)[0]?.[0];
  if (!input) throw new Error("real-browser-hook-not-mounted");
  return input.onEnabledCategoryChange;
}

function fixture() {
  const store = createTestStore();
  store.dispatch(summaryRefreshed(workspace(0)));
  const view = render(
    <Provider stabilityCheck="always" store={store}>
      <PiSessionShellContext.Provider
        value={createPiSessionShellMock({ canOpenPiSession: false }).value}
      >
        <TaskCockpitPane />
      </PiSessionShellContext.Provider>
    </Provider>,
  );
  return {
    store,
    view,
    refresh(version: number) {
      act(() => {
        store.dispatch(summaryRefreshed(workspace(version)));
      });
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("Cockpit category callback lifetime", () => {
  it("keeps the real stable category gesture outside catalog-bearing Pane scopes", async () => {
    const f = fixture();
    const callback = latestCategoryChange();
    for (let version = 1; version <= 4; version += 1) f.refresh(version);
    expect(latestCategoryChange()).toBe(callback);
    f.view.unmount();
    const bindings = await capturedBindings(callback);
    expect(bindings).toContain("dispatch");
    expect(bindings).not.toContain("workspace");
    expect(bindings).not.toContain("piRpcActivityLog");
    expect(bindings).not.toContain("aiActivityBrowser");
  });

  it("changes only the requested category through the same callback after catalog replacement", () => {
    const f = fixture();
    const callback = latestCategoryChange();
    for (let version = 1; version <= 4; version += 1) f.refresh(version);
    const before = f.store.getState();
    act(() => callback("thinking", true));
    const after = f.store.getState();
    expect(latestCategoryChange()).toBe(callback);
    expect(after.uiPrefs.cockpitAiActivityEnabledCategories).toEqual({
      ...before.uiPrefs.cockpitAiActivityEnabledCategories,
      thinking: true,
    });
    expect(after.uiPrefs.cockpitAiSelection).toEqual(before.uiPrefs.cockpitAiSelection);
    expect(after.uiPrefs.activeCockpitRailPanel).toBe(before.uiPrefs.activeCockpitRailPanel);
    expect(after.workspace).toBe(before.workspace);
    expect(after.harness).toBe(before.harness);
    expect(after.piRpc).toBe(before.piRpc);
    act(() => callback("thinking", false));
    expect(f.store.getState().uiPrefs.cockpitAiActivityEnabledCategories.thinking).toBe(false);
  });
});
