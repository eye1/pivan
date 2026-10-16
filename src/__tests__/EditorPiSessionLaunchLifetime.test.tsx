import { act } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import { useOpenPiSession } from "../features/session-launch/hooks/usePiSessionShellActions";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { useAppSelector } from "../store/hooks";
import type { WorkspaceSummary } from "../types";
import { capturedBindings } from "./callbackCapture";
import { createTestStore } from "./factories/store";

type Actions = ReturnType<typeof useEditorPiSessionLaunchActions>;
type Hook = { memoizedState?: { inst?: { destroy?: unknown } }; next: Hook | null };
type Fiber = {
  type: unknown;
  child: Fiber | null;
  sibling: Fiber | null;
  memoizedState: Hook | null;
};
const disposals: (() => void)[] = [];
const noop = () => undefined;
const dialogNames = [
  "newSessionDialog",
  "backupHelpDialog",
  "harnessSyncRepairDialog",
  "localCheckRepairDialog",
] as const;

function mountActions() {
  const store = createTestStore();
  const setPiTabs = vi.fn();
  const hideKanbanBoard = vi.fn();
  const tabs: Parameters<typeof useEditorPiSessionLaunchActions>[0]["tabs"] = [];
  const readiness: Parameters<typeof useOpenPiSession>[0]["responseReadinessBySessionIdRef"] = {
    current: new Map(),
  };
  let current: Actions | undefined;
  let open: ReturnType<typeof useOpenPiSession> | undefined;
  function Probe() {
    const summary = useAppSelector((state) => state.workspace.summary);
    if (!summary) throw new Error("missing fixture summary");
    open = useOpenPiSession({
      dispatch: store.dispatch,
      workspaceSummary: summary,
      defaultPiModel: null,
      defaultPiThinkingLevel: null,
      setPiTabs,
      setActivePiSessionId: noop,
      setPiFocusCounter: noop,
      responseReadinessBySessionIdRef: readiness,
    });
    current = useEditorPiSessionLaunchActions({
      workspaceRoot: summary.root,
      allReposGitStatus: null,
      harnessDivergenceIndicator: { visible: false },
      workspaceCiMonitorRecord: null,
      ciMonitorInFlight: false,
      ciMonitorLastSweepAt: null,
      ciMonitorLastError: null,
      hideKanbanBoard,
      openPiSession: open,
      tabs,
      selectPiSession: noop,
    });
    return null;
  }
  function refresh(version: number) {
    const summary: WorkspaceSummary = {
      root: "/editor-lifetime-fixture",
      epics: [],
      repos: [],
      currentUser: { name: `version-${version}`, error: null },
    };
    act(() => store.dispatch(summaryRefreshed(summary)));
  }
  refresh(0);
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() =>
    root.render(
      <Provider store={store}>
        <Probe />
      </Provider>,
    ),
  );
  disposals.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return {
    refresh,
    setPiTabs,
    hideKanbanBoard,
    read() {
      if (!current || !open) throw new Error("probe not mounted");
      return { actions: current, open };
    },
    mountedCleanups() {
      // React 19 effect storage: inspect the actual installed cleanup, not a new
      // effect factory that React can replace without rerunning an empty-deps effect.
      const internal = root as unknown as { _internalRoot: { current: Fiber } };
      const pending = [internal._internalRoot.current];
      let probe: Fiber | undefined;
      let visited = 0;
      while (pending.length) {
        expect(++visited).toBeLessThan(100);
        const fiber = pending.pop()!;
        if (fiber.type === Probe) {
          probe = fiber;
          break;
        }
        if (fiber.child) pending.push(fiber.child);
        if (fiber.sibling) pending.push(fiber.sibling);
      }
      expect(probe).toBeDefined();
      const cleanups: object[] = [];
      let hook = probe!.memoizedState;
      let slots = 0;
      while (hook) {
        expect(++slots).toBeLessThan(100);
        const cleanup = hook.memoizedState?.inst?.destroy;
        if (typeof cleanup === "function") cleanups.push(cleanup);
        hook = hook.next;
      }
      expect(cleanups.length).toBeGreaterThan(0);
      return cleanups;
    },
  };
}

afterEach(() => {
  for (const dispose of disposals.splice(0)) dispose();
});

describe("editor launch callback lifetime", () => {
  it.each(dialogNames)(
    "isolates %s request/cancel scopes after catalog replacement",
    async (name) => {
      const fixture = mountActions();
      for (let version = 1; version <= 4; version++) fixture.refresh(version);
      for (const callback of [
        fixture.read().actions[name].request,
        fixture.read().actions[name].cancel,
      ]) {
        const bindings = await capturedBindings(callback);
        expect(bindings).not.toContain("openPiSession");
        expect(bindings).not.toContain("startOrdinaryPiSession");
        expect(bindings).not.toContain("allReposGitStatus");
      }
    },
  );

  it("isolates the mounted cleanup from catalog-bearing launch callbacks", async () => {
    const fixture = mountActions();
    for (let version = 1; version <= 4; version++) fixture.refresh(version);
    const scopes: string[][] = [];
    for (const cleanup of fixture.mountedCleanups()) scopes.push(await capturedBindings(cleanup));
    const mountedScopes = scopes.filter((bindings) => bindings.includes("mounted"));
    expect(mountedScopes).toHaveLength(1);
    expect(mountedScopes[0]).not.toContain("openPiSession");
    expect(mountedScopes[0]).not.toContain("startOrdinaryPiSession");
  });

  it("preserves dialog identities and request/cancel behavior without launching a session", () => {
    const fixture = mountActions();
    const initial = fixture.read();
    for (let version = 1; version <= 24; version++) fixture.refresh(version);
    expect(fixture.read().open).not.toBe(initial.open);
    for (const name of dialogNames) {
      expect(fixture.read().actions[name].open).toBe(false);
      act(() => fixture.read().actions[name].request());
      expect(fixture.read().actions[name].open).toBe(true);
      act(() => fixture.read().actions[name].cancel());
      expect(fixture.read().actions[name].open).toBe(false);
      expect(fixture.read().actions[name].request).toBe(initial.actions[name].request);
      expect(fixture.read().actions[name].cancel).toBe(initial.actions[name].cancel);
    }
    expect(fixture.setPiTabs).not.toHaveBeenCalled();
    expect(fixture.hideKanbanBoard).not.toHaveBeenCalled();
  });
});
