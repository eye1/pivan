import { act } from "@testing-library/react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useEditorPiSessionLaunchActions } from "../features/session-launch/hooks/useEditorPiSessionLaunchActions";
import { useOpenPiSession } from "../features/session-launch/hooks/usePiSessionShellActions";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { buildWorkspaceEpicAssistantPrompt } from "../features/session-launch/prompts/epicAssistantPrompt";
import { makeEpicSummary } from "./factories/index";
import { piRpcStartSession } from "../services/piRpc";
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
vi.mock("../features/session-launch/prompts/epicAssistantPrompt", () => ({
  buildWorkspaceEpicAssistantPrompt: vi.fn(),
}));
vi.mock("../services/piRpc", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../services/piRpc")>()),
  piRpcStartSession: vi.fn(() => new Promise<number>(() => undefined)),
}));

const dialogNames = [
  "newSessionDialog",
  "harnessSyncRepairDialog",
  "localCheckRepairDialog",
] as const;

function mountActions(
  openOverride?: Parameters<typeof useEditorPiSessionLaunchActions>[0]["openPiSession"],
) {
  const store = createTestStore();
  const setPiTabs = vi.fn<Parameters<typeof useOpenPiSession>[0]["setPiTabs"]>();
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
      aiSessionDefaults: store.getState().uiPrefs.aiSessionDefaults,
      setPiTabs,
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
      openPiSession: openOverride ?? open,
      tabs,
    });
    return null;
  }
  function refresh(version: number, root = "/editor-lifetime-fixture") {
    const summary: WorkspaceSummary = {
      root,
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
      <Provider stabilityCheck="always" store={store}>
        <Probe />
      </Provider>,
    ),
  );
  disposals.push(() => {
    act(() => root.unmount());
    container.remove();
  });
  return {
    store,
    refresh,
    setPiTabs,
    hideKanbanBoard,
    read() {
      if (!current || !open) throw new Error("probe not mounted");
      return { actions: current, open };
    },
    mountedCleanups() {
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
  vi.clearAllMocks();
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

  it("keeps mounted cleanup callbacks separate from catalog and launch state", async () => {
    const fixture = mountActions();
    fixture.refresh(1);
    for (const cleanup of fixture.mountedCleanups()) {
      const bindings = await capturedBindings(cleanup);
      expect(bindings).not.toContain("openPiSession");
      expect(bindings).not.toContain("startOrdinaryPiSession");
      expect(bindings).not.toContain("allReposGitStatus");
    }
  });

  it("keeps the Epic dialog and landing unchanged when prompt construction rejects", async () => {
    const { store, read, hideKanbanBoard, setPiTabs } = mountActions();
    const error = new Error("prompt unavailable");
    vi.mocked(buildWorkspaceEpicAssistantPrompt).mockRejectedValueOnce(error);
    const epic = makeEpicSummary();
    act(() => read().actions.newSessionDialog.request());
    const { tabs, uiPrefs, harness } = store.getState();
    await act(async () => {
      await expect(
        read().actions.newSessionDialog.start({
          mode: "epic-assistant",
          epic,
          assistantTemplate: "builtin:coordinator",
        }),
      ).rejects.toBe(error);
    });
    expect(buildWorkspaceEpicAssistantPrompt).toHaveBeenCalledWith({
      epic,
      workspaceRoot: "/editor-lifetime-fixture",
      assistantTemplate: "builtin:coordinator",
    });
    expect(read().actions.newSessionDialog.open).toBe(true);
    expect(store.getState().tabs).toEqual({
      ...tabs,
      focusIntentGeneration: tabs.focusIntentGeneration + 1,
    });
    expect(store.getState().uiPrefs).toBe(uiPrefs);
    expect(store.getState().harness).toBe(harness);
    expect(piRpcStartSession).not.toHaveBeenCalled();
    expect(hideKanbanBoard).not.toHaveBeenCalled();
    expect(setPiTabs).not.toHaveBeenCalled();
  });

  it.each([undefined, makeEpicSummary()])(
    "refuses an Epic assistant launch if the workspace changed during prompt preparation (epic=%s)",
    async (epic) => {
      const { read, refresh } = mountActions();
      let resolvePrompt!: (prompt: string) => void;
      vi.mocked(buildWorkspaceEpicAssistantPrompt).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePrompt = resolve;
          }),
      );
      act(() => read().actions.newSessionDialog.request());
      const launch = read().actions.newSessionDialog.start({
        mode: "epic-assistant",
        epic,
        assistantTemplate: "builtin:coordinator",
      });
      refresh(1, "/different-workspace");
      resolvePrompt("Start this epic assistant.");
      await expect(launch).rejects.toThrow(
        "The workspace changed. Reopen New AI Session to start again.",
      );
      expect(read().actions.newSessionDialog.open).toBe(true);
      expect(piRpcStartSession).not.toHaveBeenCalled();
    },
  );

  it("lands a confirmed plain session without preparing a prompt", async () => {
    const { store, read, hideKanbanBoard } = mountActions();
    act(() => read().actions.newSessionDialog.request());
    await act(async () => read().actions.newSessionDialog.start({ mode: "plain" }));
    expect(read().actions.newSessionDialog.open).toBe(false);
    expect(piRpcStartSession).toHaveBeenCalledOnce();
    expect(buildWorkspaceEpicAssistantPrompt).not.toHaveBeenCalled();
    expect(hideKanbanBoard).toHaveBeenCalledOnce();
    expect(store.getState().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    expect(store.getState().uiPrefs).toMatchObject({
      sidebarView: "pi-sessions",
      activeCockpitRailPanel: "session",
    });
  });

  it("opens template repair directly with the repair defaults and workspace context", async () => {
    const open = vi.fn<NonNullable<Parameters<typeof mountActions>[0]>>(() => "template-repair");
    const { read, store } = mountActions(open);
    const workspaceRoot = store.getState().workspace.summary!.root;
    await act(async () => {
      const started = read().actions.startTemplateRepair({
        workspaceRoot,
        sourceAvailable: false,
        sourceCheckout: null,
        entries: [],
      });
      expect(open).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          defaultGroup: "repairCleanup",
          shellContext: { templateRepairRoot: workspaceRoot },
        }),
      );
      const options = open.mock.calls[0][0];
      expect(options?.launchIdentity).toBeUndefined();
      options?.onInitialPromptResult?.(true);
      await expect(started).resolves.toBe(true);
    });
  });

  it.each([false, true])(
    "captures Epic assistant focus before preparing its prompt (navigation=%s)",
    async (navigate) => {
      const { store, read, hideKanbanBoard, setPiTabs } = mountActions();
      const epic = makeEpicSummary({ id: "E0005" });
      let resolvePrompt!: (prompt: string) => void;
      vi.mocked(buildWorkspaceEpicAssistantPrompt).mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePrompt = resolve;
          }),
      );
      let launch!: Promise<void>;
      act(() => {
        launch = read().actions.newSessionDialog.start({
          mode: "epic-assistant",
          epic,
          assistantTemplate: "builtin:coordinator",
          sessionName: "  Planning notes  ",
        });
      });
      const chosenFile = "project-file:/editor-lifetime-fixture/README.md";
      if (navigate) act(() => store.dispatch(userTabActivated(chosenFile)));
      await act(async () => {
        resolvePrompt("Start this epic assistant.");
        await launch;
      });

      expect(piRpcStartSession).toHaveBeenCalledWith(
        expect.any(String),
        undefined,
        expect.objectContaining({ displayType: "epic", freshConversation: true }),
      );
      expect(setPiTabs.mock.calls[0][0]([])).toEqual([
        expect.objectContaining({
          label: "Planning notes",
          launchIdentity: { role: "epic", epicId: "E0005" },
        }),
      ]);
      expect(store.getState().tabs.activeTabId).toBe(navigate ? chosenFile : LIVE_COCKPIT_TAB_ID);
      expect(hideKanbanBoard).toHaveBeenCalledTimes(navigate ? 0 : 1);
      expect(Boolean(store.getState().harness.pendingPiRpcSessionId)).toBe(!navigate);
    },
  );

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
