import { beforeEach, describe, expect, it, vi } from "vitest";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { piAuthListProviders } from "../features/session-interaction/adapters/piAuth";
import {
  openOrdinaryPiSession,
  type OrdinarySessionBindings,
} from "../features/session-launch/adapters/ordinaryPiSession";
import type { PiSessionTabInfo } from "../features/session-launch/domain/shellModel";
import {
  closeShellSession,
  selectActivePiSession,
  selectShellSession,
} from "../features/session-launch/state/sessionShellActions";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import * as rpc from "../services/piRpc";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import {
  harnessSlice,
  piRpcSessionRegistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { taskRemembered } from "../store/slices/sessionsSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { makeEpicSummary } from "./factories/epic";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";

vi.mock("../services/piRpc");
vi.mock("../features/session-interaction/adapters/piAuth");
const start = vi.mocked(rpc.piRpcStartSession);
const close = vi.mocked(rpc.piRpcCloseSession);
const response = vi.mocked(rpc.piRpcSendRawAndWaitForResponsePayload);
const raw = vi.mocked(rpc.piRpcSendRaw);
const ack = vi.mocked(rpc.piRpcSendRawAndWaitForResponse);
const send = vi.mocked(rpc.piRpcSendInput);
const history = vi.mocked(rpc.piRpcLoadSessionActivity);
const models = vi.mocked(rpc.piRpcGetAvailableModelsSnapshot);
const home = "/ws";
const path = "/history/saved.jsonl";
const overrides = { model: { provider: "openai", id: "gpt-5" }, thinkingLevel: "high" } as const;
const savedSettings = { model: { provider: "fixture", id: "saved-B" }, thinkingLevel: "high" };
const resumeSession = { id: "saved", path, label: "Saved", timestamp: "" };
const chosenTask = { sessionId: "chosen", label: "Chosen task", cockpitSessionId: 3 };
const plannerModel = { provider: "fixture", id: "planner" };
const workerModel = { provider: "fixture", id: "worker" };
const epicModel = { provider: "fixture", id: "epic-assistant" };
const repairModel = { provider: "fixture", id: "repair" };
const roleDefaults = {
  planner: { model: plannerModel, thinking: "low" },
  implementation: { model: workerModel, thinking: "high" },
  epic: { model: epicModel, thinking: "medium" },
  repairCleanup: { model: repairModel, thinking: "off" },
};

beforeEach(() => {
  vi.resetAllMocks();
  start.mockResolvedValue(7);
  close.mockResolvedValue(undefined);
  send.mockResolvedValue(undefined);
  raw.mockResolvedValue(undefined);
  ack.mockResolvedValue(undefined);
  let active = savedSettings.model;
  response.mockImplementation(async (sessionId, json) => {
    const { type, modelId, provider } = JSON.parse(json);
    if (type === "set_model") active = { id: modelId, provider };
    return {
      sessionId,
      command: type,
      success: true,
      data:
        type === "get_available_thinking_levels"
          ? { levels: ["off", "high"] }
          : { ...savedSettings, model: active },
    };
  });
  history.mockResolvedValue({ sessionPath: path, entries: [], savedSettings });
  models.mockResolvedValue({ models: [overrides.model] });
  vi.mocked(rpc.piRpcGetAvailableThinkingLevels).mockResolvedValue({ levels: ["off", "high"] });
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

function setup() {
  const store = createTestStore();
  const workspace = makeWorkspaceSummary({ root: home, epics: [makeEpicSummary({ id: "E0007" })] });
  store.dispatch(workspaceSlice.actions.workspaceLoaded(workspace));
  let local: PiSessionTabInfo[] = [];
  const lifetimes: OrdinarySessionBindings["lifetimes"] = new Map();
  const focus = vi.fn();
  const clearDrafts = vi.fn();
  const actions = {
    open(
      options: Parameters<typeof openOrdinaryPiSession>[0] = {},
      bindings: Partial<OrdinarySessionBindings> = {},
    ) {
      return openOrdinaryPiSession(
        { showCockpit: true, ...options },
        {
          dispatch: store.dispatch,
          getState: store.getState,
          workspaceSummary: workspace,
          aiSessionDefaults: store.getState().uiPrefs.aiSessionDefaults,
          setPiTabs: (update) => {
            local = update(local);
          },
          focus,
          lifetimes,
          ...bindings,
        },
      );
    },
    close(sessionId: string, displayed = local) {
      return closeShellSession(store, { local, displayed }, sessionId, lifetimes.get(sessionId), {
        preserveTiming: async () => {},
        clearPresentation: (remaining) => {
          local = remaining;
          clearDrafts(sessionId);
        },
        closeNative: () => {
          lifetimes.delete(sessionId);
          return close(sessionId);
        },
      });
    },
    select(tab: PiSessionTabInfo, showSession = false) {
      selectShellSession(store, [tab], tab.sessionId, showSession, focus);
    },
  };
  return {
    store,
    lifetimes,
    actions,
    focus,
    clearDrafts,
    tabs: () => local,
    state: store.getState,
  };
}

function commands(sessionId: string) {
  return [ack, raw, response]
    .flatMap((mock) =>
      mock.mock.calls.map(([id, json], index) => ({
        id,
        json,
        order: mock.mock.invocationCallOrder[index],
      })),
    )
    .filter(({ id }) => id === sessionId)
    .sort((a, b) => a.order - b.order)
    .map(({ json }) => String(JSON.parse(json).type));
}

function registered(store: ReturnType<typeof createTestStore>, tab = chosenTask) {
  store.dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: tab.cockpitSessionId,
      rpcSessionId: tab.sessionId,
      label: tab.label,
    }),
  );
  store.dispatch(taskRemembered({ sessionId: tab.cockpitSessionId, taskPath: "/ws/task" }));
  store.dispatch(userLiveSessionChanged(tab.cockpitSessionId));
}

describe("session row actions", () => {
  it.each([
    { visible: false, requested: false, pending: false, rail: "session" },
    { visible: true, requested: false, pending: false, rail: "trace" },
    { visible: true, requested: true, pending: true, rail: "session" },
  ])(
    "routes a row with Cockpit visible=$visible, forced Session=$requested, pending=$pending",
    ({ visible, requested, pending, rail }) => {
      const { store, actions, state, focus } = setup();
      registered(store);
      store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("trace"));
      if (visible) store.dispatch(uiPrefsSlice.actions.cockpitShown());
      const tab = pending
        ? { sessionId: "pending", label: "Starting", cockpitSessionId: null }
        : chosenTask;
      actions.select(tab, requested);
      expect(selectActivePiSession(state())).toBe(tab.sessionId);
      expect(state().harness.pendingPiRpcSessionId).toBe(pending ? tab.sessionId : null);
      expect(state().uiPrefs).toMatchObject({ cockpitVisible: true, activeCockpitRailPanel: rail });
      expect(state().tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
      const { focusIntentGeneration } = state().tabs;
      actions.select(tab, requested);
      expect(state().tabs.focusIntentGeneration).toBe(focusIntentGeneration);
      expect(focus).toHaveBeenCalledTimes(2);
    },
  );

  it("clears registered facts and drafts before native close and switches to the next row", async () => {
    const { store, actions, state, clearDrafts, tabs } = setup();
    const gate = deferred<number>();
    start.mockReturnValueOnce(gate.promise);
    const next = actions.open({})!;
    registered(store);
    store.dispatch(harnessSlice.actions.agentBusy({ sessionId: 3 }));
    store.dispatch(piRpcSlice.actions.sessionConnecting(chosenTask.sessionId));
    close.mockImplementationOnce(async () => {
      expect(state().piRpc.sessions[chosenTask.sessionId]).toBeUndefined();
      expect(state().harness.piRpcSessionIds).not.toContain(3);
      expect(state().harness.piRpcSessionIdByCockpitId[3]).toBeUndefined();
      expect(state().harness.piRpcSessionLabelByCockpitId[3]).toBeUndefined();
      expect(state().sessions.byId[3]).toBeUndefined();
      expect(clearDrafts).toHaveBeenCalledWith(chosenTask.sessionId);
    });
    await actions.close(chosenTask.sessionId, [chosenTask, ...tabs()]);
    expect(selectActivePiSession(state())).toBe(next);
    await actions.close(next);
    expect(close.mock.calls).toEqual([[chosenTask.sessionId], [next]]);
    expect(selectActivePiSession(state())).toBeNull();
    gate.resolve(7);
  });
});

describe("a helper closed for its watcher", () => {
  it.each([
    { viewing: "helper", shown: "watcher" },
    { viewing: "other", shown: "other" },
  ])("shows the $shown tab when the operator views the $viewing", async ({ viewing, shown }) => {
    const { store, state } = setup();
    const tab = (sessionId: string): PiSessionTabInfo => ({
      sessionId,
      label: sessionId,
      cockpitSessionId: null,
    });
    const tabs = [tab("watcher"), tab("helper"), tab("other")];
    store.dispatch(harnessSlice.actions.userPendingPiSessionSelected(viewing));
    const showLatest = vi.fn();
    await closeShellSession(store, { local: tabs, displayed: tabs }, "helper", undefined, {
      preserveTiming: async () => {},
      clearPresentation: () => {},
      closeNative: async () => {},
      retainSelection: true,
      fallbackSessionId: "watcher",
      showLatest,
    });
    expect(selectActivePiSession(state())).toBe(shown);
    expect(showLatest.mock.calls).toEqual(viewing === "helper" ? [["watcher"]] : []);
  });
});

describe("ordinary session assembly", () => {
  it.each(["Starting analysis: wasted tool calls", "Starting storage cleanup"])(
    "tracks %s until connect without landing or waiting for the prompt",
    async (jobLabel) => {
      const { actions, store, state, focus, tabs } = setup();
      registered(store);
      store.dispatch(uiPrefsSlice.actions.cockpitShown());
      store.dispatch(uiPrefsSlice.actions.cockpitRailPanelSet("friction"));
      store.dispatch(userTabActivated("project-file:/ws/README.md"));
      const originalTabs = state().tabs;
      const startup = deferred<number>();
      const prompt = deferred<void>();
      start.mockReturnValueOnce(startup.promise);
      send.mockImplementationOnce(() => {
        expect(state().backgroundTaskJobs.jobs).toEqual([]);
        return prompt.promise;
      });

      const id = actions.open({ backgroundStartLabel: jobLabel, initialPrompt: "Analyze" });
      expect(state().backgroundTaskJobs.jobs).toEqual([
        expect.objectContaining({ id, label: jobLabel, workspaceRoot: home }),
      ]);
      expect(selectActivePiSession(state())).toBe(chosenTask.sessionId);
      expect(state().tabs).toBe(originalTabs);
      startup.resolve(7);
      await vi.waitFor(() => expect(send).toHaveBeenCalledWith(id, "Analyze"));
      expect(tabs()).toEqual([expect.objectContaining({ sessionId: id, cockpitSessionId: 7 })]);
      expect(selectActivePiSession(state())).toBe(chosenTask.sessionId);
      expect(state().tabs).toBe(originalTabs);
      expect(state().uiPrefs).toMatchObject({
        cockpitVisible: true,
        activeCockpitRailPanel: "friction",
      });
      expect(focus).not.toHaveBeenCalled();
      prompt.resolve(undefined);
    },
  );

  it("leaves no background job after a synchronous refusal or native startup rejection", async () => {
    const { actions, state } = setup();
    const options = { backgroundStartLabel: "Starting storage cleanup" };
    expect(actions.open(options, { workspaceSummary: null })).toBeNull();
    expect(state().backgroundTaskJobs.jobs).toEqual([]);
    expect(start).not.toHaveBeenCalled();

    const startup = deferred<number>();
    start.mockReturnValueOnce(startup.promise);
    const id = actions.open(options)!;
    expect(state().backgroundTaskJobs.jobs).toHaveLength(1);
    startup.reject(new Error("Native startup refused"));
    await vi.waitFor(() => expect(state().backgroundTaskJobs.jobs).toEqual([]));
    expect(state().piRpc.sessions[id].error).toContain("Native startup refused");
    expect(state().harness.piRpcSessionIds).toEqual([]);
  });
  it("requires a workspace and registers the pending selection as the live session", async () => {
    const { actions, state } = setup();
    expect(actions.open({}, { workspaceSummary: null })).toBeNull();
    expect(start).not.toHaveBeenCalled();
    const id = actions.open()!;
    expect(state().harness.pendingPiRpcSessionId).toBe(id);
    await vi.waitFor(() =>
      expect(state().harness).toMatchObject({ piRpcSessionIds: [7], liveCockpitSessionId: 7 }),
    );
    expect(selectActivePiSession(state())).toBe(id);
  });

  it.each(["delayed", "failed"] as const)(
    "keeps selected Resume restoring until %s preferences settle",
    async (scenario) => {
      const { actions, state, lifetimes } = setup();
      const pref =
        deferred<Awaited<ReturnType<typeof rpc.piRpcSendRawAndWaitForResponsePayload>>>();
      response.mockReturnValueOnce(pref.promise);
      const id = actions.open({ resumeSession })!;
      await vi.waitFor(() => expect(response).toHaveBeenCalled());
      expect(state().piRpc.sessions[id].isRestoringSession).toBe(true);
      expect(state().harness.piRpcSessionIds).toEqual([]);
      const ok = scenario === "delayed";
      pref.resolve({
        sessionId: id,
        command: "get_state",
        success: ok,
        data: ok ? savedSettings : null,
        ...(ok ? {} : { error: "transport admission failed" }),
      });
      lifetimes.get(id)?.ready();
      await vi.waitFor(() => expect(lifetimes.has(id)).toBe(false));
      if (ok) {
        expect(state().piRpc.sessions[id].isRestoringSession).toBe(false);
        expect(state().harness.piRpcSessionIds).toEqual([7]);
      } else {
        expect(state().piRpc.sessions[id].error).toContain("transport admission failed");
        expect(state().harness.piRpcSessionIds).toEqual([]);
        expect(close).not.toHaveBeenCalled();
      }
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, resumeSession])(
    "keeps user-selected task when a launch connects behind it (%j)",
    async (resume) => {
      const { store, actions, state, lifetimes } = setup();
      const gate = deferred<number>();
      start.mockReturnValueOnce(gate.promise);
      registered(store);
      const sid = actions.open({ resumeSession: resume })!;
      expect(selectActivePiSession(state())).toBe(sid);
      actions.select(chosenTask);
      gate.resolve(7);
      lifetimes.get(sid)?.ready();
      await vi.waitFor(() => expect(state().harness.piRpcSessionIds).toContain(7));
      expect(selectActivePiSession(state())).toBe(chosenTask.sessionId);
      expect(state().sessions.byId[3]?.taskPath).toBe("/ws/task");
    },
  );

  it("does not steal editor navigation when the two starts settle out of order", async () => {
    const { actions, store, state, tabs } = setup();
    const first = deferred<number>();
    const second = deferred<number>();
    start.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    actions.open();
    const newest = actions.open();
    actions.select(tabs()[1]);
    store.dispatch(userTabActivated("project-file:/ws/README.md"));
    const activation = state().tabs.activationRequestId;
    second.resolve(8);
    await vi.waitFor(() => expect(state().harness.piRpcSessionIds).toEqual([8]));
    first.resolve(7);
    await vi.waitFor(() => expect(state().harness.piRpcSessionIds).toEqual([8, 7]));
    expect(selectActivePiSession(state())).toBe(newest);
    expect(state().tabs).toMatchObject({
      activeTabId: "project-file:/ws/README.md",
      activationRequestId: activation,
    });
  });

  it.each(["rejects", "succeeds", "looks up capabilities"] as const)(
    "drops late startup after close when it %s",
    async (scenario) => {
      const { actions, state, tabs, lifetimes } = setup();
      const startup = deferred<number>();
      const available = deferred<Awaited<ReturnType<typeof rpc.piRpcGetAvailableModelsSnapshot>>>();
      if (scenario === "looks up capabilities") models.mockReturnValueOnce(available.promise);
      else start.mockReturnValueOnce(startup.promise);
      const sid = actions.open(
        { openResumePicker: scenario !== "looks up capabilities" },
        {
          aiSessionDefaults: {
            ...roleDefaults,
            planner: { model: overrides.model, thinking: null },
          },
        },
      )!;
      if (scenario === "looks up capabilities")
        await vi.waitFor(() => expect(models).toHaveBeenCalled());
      const lifetime = lifetimes.get(sid)!;
      await actions.close(sid);
      if (scenario === "rejects") startup.reject(new Error("late"));
      else if (scenario === "succeeds") startup.resolve(7);
      else available.resolve({ models: [overrides.model] });
      await new Promise<void>((done) => setImmediate(done));
      expect(lifetime.isCurrent()).toBe(false);
      expect(tabs()).toEqual([]);
      expect(state().piRpc.sessions).toEqual({});
      expect(state().harness).toMatchObject({ piRpcSessionIds: [], liveCockpitSessionId: null });
      expect(raw).not.toHaveBeenCalled();
      expect(ack.mock.calls.map(([, json]) => JSON.parse(json).type)).toEqual(
        scenario === "looks up capabilities" ? ["set_session_name"] : [],
      );
    },
  );

  it.each(["plain", "picker", "selected", "switched"] as const)(
    "keeps startup rejection on the %s row without starting follow-ups",
    async (mode) => {
      const { actions, state } = setup();
      const gate = deferred<number>();
      start.mockReturnValueOnce(gate.promise);
      const sid = actions.open({
        openResumePicker: mode === "picker" || mode === "switched",
        resumeSession: mode === "selected" ? resumeSession : undefined,
      })!;
      const other = mode === "switched" ? actions.open() : null;
      gate.reject(new Error("Bundled Pi entrypoint missing: /diagnostic/cli.js"));
      await vi.waitFor(() =>
        expect(state().piRpc.sessions[sid]).toMatchObject({
          status: "error",
          isConnected: false,
          isRunning: false,
          error: expect.stringContaining("Bundled Pi entrypoint missing"),
        }),
      );
      expect(state().harness.piRpcSessionIds).toEqual(other ? [7] : []);
      expect(selectActivePiSession(state())).toBe(other ?? sid);
      expect(commands(sid)).toEqual([]);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ role: "epic" as const }, {}],
    [{ role: "duty" as const, epicId: "E0007" }, { dutyEpicId: "E0007" }],
  ])("uses the Epic assistant pair for a fresh %o launch", async (launchIdentity, claim) => {
    const { actions, lifetimes } = setup();
    models.mockResolvedValue({ models: [plannerModel, epicModel] });
    vi.mocked(rpc.piRpcGetAvailableThinkingLevels).mockResolvedValue({ levels: ["low", "medium"] });
    const sid = actions.open({ launchIdentity }, { aiSessionDefaults: roleDefaults })!;
    await vi.waitFor(() => expect(lifetimes.has(sid)).toBe(false));
    expect(start.mock.calls[0]?.[2]).toMatchObject({ displayType: launchIdentity.role, ...claim });
    expect(ack.mock.calls.slice(1).map(([, json]) => JSON.parse(json))).toEqual([
      { type: "set_model", provider: "fixture", modelId: "epic-assistant" },
      { type: "set_thinking_level", level: "medium" },
    ]);
  });

  it.each([
    ["repair defaults", "repairCleanup", roleDefaults.repairCleanup, undefined, repairModel, "off"],
    [
      "unset repair defaults",
      "repairCleanup",
      { model: null, thinking: null },
      undefined,
      plannerModel,
      "low",
    ],
    [
      "inherited model",
      "repairCleanup",
      { model: null, thinking: "off" },
      undefined,
      plannerModel,
      "off",
    ],
    [
      "overridden model and inherited thinking",
      "repairCleanup",
      { model: repairModel, thinking: null },
      { model: overrides.model },
      overrides.model,
      "low",
    ],
    [
      "overridden thinking",
      "repairCleanup",
      roleDefaults.repairCleanup,
      { thinkingLevel: "high" },
      repairModel,
      "high",
    ],
    ["plain session", undefined, roleDefaults.repairCleanup, undefined, plannerModel, "low"],
  ] as const)(
    "sends the effective model and thinking for %s",
    async (_scenario, defaultGroup, repairCleanup, choices, expectedModel, level) => {
      const { actions, lifetimes } = setup();
      models.mockResolvedValue({ models: [plannerModel, repairModel, overrides.model] });
      vi.mocked(rpc.piRpcGetAvailableThinkingLevels).mockResolvedValue({
        levels: ["off", "low", "high"],
      });
      const sid = actions.open(
        { defaultGroup, overrides: choices },
        { aiSessionDefaults: { ...roleDefaults, repairCleanup } },
      )!;
      await vi.waitFor(() => expect(lifetimes.has(sid)).toBe(false));
      expect(start.mock.calls[0]?.[2]?.displayType).toBe("other");
      const requests = [...ack.mock.calls, ...response.mock.calls].map(([, json]) =>
        JSON.parse(json),
      );
      expect(requests.filter(({ type }) => type === "set_model")).toEqual([
        expect.objectContaining({ provider: expectedModel.provider, modelId: expectedModel.id }),
      ]);
      expect(requests.filter(({ type }) => type === "set_thinking_level")).toEqual([
        expect.objectContaining({ level }),
      ]);
    },
  );

  it.each(["plain", "epic", "picker", "selected"] as const)(
    "assembles only %s startup effects",
    async (mode) => {
      const { actions, lifetimes } = setup();
      const sid = actions.open(
        {
          label: "Repair",
          initialPrompt: "  repair  ",
          launchIdentity: mode === "epic" ? { role: "epic", epicId: "E0007" } : undefined,
          overrides,
          openResumePicker: mode === "picker",
          resumeSession: mode === "selected" ? resumeSession : undefined,
        },
        { aiSessionDefaults: roleDefaults },
      )!;
      lifetimes.get(sid)?.ready();
      await vi.waitFor(() => expect(lifetimes.has(sid)).toBe(false));
      const issued = commands(sid);
      const fresh = mode === "plain" || mode === "epic";
      expect(start.mock.calls[0]?.[2]?.freshConversation).toBe(fresh ? true : undefined);
      if (fresh) {
        expect(issued).toEqual([
          "set_session_name",
          "set_model",
          "get_state",
          "set_thinking_level",
        ]);
        expect(ack).toHaveBeenNthCalledWith(
          1,
          sid,
          JSON.stringify({ type: "set_session_name", name: "Repair" }),
          ["set_session_name"],
        );
        expect(response.mock.calls.map(([, json]) => JSON.parse(json))).toContainEqual(
          expect.objectContaining({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
        );
        expect(ack.mock.calls.slice(1).map(([, json]) => JSON.parse(json))).toEqual([
          { type: "set_thinking_level", level: "high" },
        ]);
        expect(send).toHaveBeenCalledExactlyOnceWith(sid, "repair");
        expect(ack.mock.invocationCallOrder.at(-1)!).toBeLessThan(send.mock.invocationCallOrder[0]);
      } else {
        expect(send).not.toHaveBeenCalled();
        for (const command of ["set_model", "set_thinking_level", "resume_session"])
          expect(issued).not.toContain(command);
        if (mode === "picker") expect(issued).toEqual(["set_session_name", "list_sessions"]);
        else {
          expect(issued).toEqual(expect.arrayContaining(["get_state", "get_messages"]));
          expect(issued).not.toContain("set_session_name");
          expect(issued).not.toContain("list_sessions");
          expect(start).toHaveBeenCalledExactlyOnceWith(sid, undefined, {
            sessionContext: null,
            sessionPath: path,
          });
          expect(history).toHaveBeenCalledWith(path);
          expect(history.mock.invocationCallOrder[0]).toBeLessThan(
            start.mock.invocationCallOrder[0],
          );
        }
      }
    },
  );

  it.each([
    { savedName: "Epic assistant · E0007 · garmin", kind: undefined },
    { savedName: "Epic assistant E0007 garmin", kind: undefined },
    { savedName: "Renamed epic", kind: "epic" },
    { savedName: "Renamed creator", kind: "creator" },
    { savedName: "Renamed task", kind: "task" },
    { savedName: "Renamed ordinary", kind: "other" },
    { savedName: "Epic assistant · E0007 · misleading label", kind: "other" },
    { savedName: "V1 grouped only", kind: null },
  ] as const)(
    "takes $savedName's type from its saved record, not its name",
    async ({ savedName, kind }) => {
      const { actions, state, lifetimes, tabs } = setup();
      const savedEpicGrouping =
        kind === undefined
          ? undefined
          : { workspaceRoot: home, epicId: "E0007", displayType: kind ?? undefined };
      history.mockResolvedValue({
        sessionPath: path,
        entries: [],
        savedSettings,
        savedEpicGrouping,
      });
      const id = actions.open({
        label: savedName,
        resumeSession: { ...resumeSession, label: savedName },
      })!;
      lifetimes.get(id)?.ready();
      await vi.waitFor(() => expect(lifetimes.has(id)).toBe(false));
      expect(start).toHaveBeenCalledExactlyOnceWith(id, undefined, {
        sessionContext: null,
        sessionPath: path,
      });
      if (savedEpicGrouping)
        expect(tabs()[0].savedGrouping).toEqual({ ...savedEpicGrouping, path });
      expect(tabs()[0].launchIdentity).toBeUndefined();
      expect(state().sessions.byId[7]?.taskPath ?? null).toBeNull();
      expect(send).not.toHaveBeenCalled();
      expect(commands(id)).not.toContain("set_session_name");
    },
  );

  it.each([
    { pin: "epic", saved: undefined, shown: "other" },
    { pin: "epic", saved: "task", shown: "task" },
    { pin: "other", saved: "epic", shown: "epic" },
    { pin: "epic", saved: "epic", shown: "epic" },
  ] as const)(
    "shows an $pin pin of a conversation saved as $saved as $shown",
    async ({ pin, saved, shown }) => {
      const { actions, lifetimes, tabs } = setup();
      history.mockResolvedValue({
        sessionPath: path,
        entries: [],
        savedSettings,
        savedEpicGrouping: { workspaceRoot: home, epicId: "E0007", displayType: saved },
      });
      const id = actions.open({
        launchIdentity: { role: pin, epicId: "E0007" },
        resumeSession,
      })!;
      lifetimes.get(id)?.ready();
      await vi.waitFor(() => expect(lifetimes.has(id)).toBe(false));
      expect(tabs()[0].launchIdentity).toEqual({ role: shown, epicId: "E0007" });
    },
  );

  it.each([
    {
      name: "exact task",
      role: "task",
      workspaceRoot: home,
      epicId: "E0007",
      returnedPath: path,
      saved: false,
      expected: roleDefaults.implementation,
    },
    {
      name: "exact epic assistant with no epic",
      role: "epic",
      workspaceRoot: home,
      epicId: null,
      returnedPath: path,
      saved: false,
      expected: roleDefaults.epic,
    },
    {
      name: "exact ordinary",
      role: "other",
      workspaceRoot: home,
      epicId: "E0007",
      returnedPath: path,
      saved: false,
      expected: roleDefaults.planner,
    },
    {
      name: "unknown",
      role: undefined,
      workspaceRoot: home,
      epicId: "E0007",
      returnedPath: path,
      saved: false,
      expected: roleDefaults.planner,
    },
    {
      name: "foreign workspace",
      role: "task",
      workspaceRoot: "/other",
      epicId: "E0007",
      returnedPath: path,
      saved: false,
      expected: roleDefaults.planner,
    },
    {
      name: "missing epic",
      role: "task",
      workspaceRoot: home,
      epicId: "E9999",
      returnedPath: path,
      saved: false,
      expected: roleDefaults.planner,
    },
    {
      name: "different file",
      role: "task",
      workspaceRoot: home,
      epicId: "E0007",
      returnedPath: "/history/other.jsonl",
      saved: false,
      expected: roleDefaults.planner,
    },
    {
      name: "valid saved choices",
      role: "task",
      workspaceRoot: home,
      epicId: "E0007",
      returnedPath: path,
      saved: true,
      expected: null,
    },
  ] as const)(
    "uses the right Resume fallback for $name history",
    async ({ role, workspaceRoot, epicId, returnedPath, saved, expected }) => {
      const { actions, lifetimes, state } = setup();
      const original = { model: savedSettings.model, thinkingLevel: "off" };
      history.mockResolvedValue({
        sessionPath: returnedPath,
        entries: [],
        savedSettings: saved ? original : undefined,
        savedEpicGrouping: { workspaceRoot, epicId, displayType: role },
      });
      models.mockResolvedValue({ models: [plannerModel, workerModel, epicModel] });
      vi.mocked(piAuthListProviders).mockResolvedValue({
        providers: [
          {
            id: "fixture",
            name: "Fixture",
            status: "ambient",
            methods: [],
            storedCredential: false,
          },
        ],
      });
      const runtime = { ...original };
      response.mockImplementation(async (sessionId, json) => {
        const command = JSON.parse(json);
        if (command.type === "set_model")
          runtime.model = { provider: command.provider, id: command.modelId };
        if (command.type === "set_thinking_level") runtime.thinkingLevel = command.level;
        return {
          sessionId,
          command: command.type,
          success: true,
          data:
            command.type === "get_available_thinking_levels"
              ? { levels: ["off", "low", "medium", "high"] }
              : { ...runtime },
        };
      });

      const id = actions.open(
        { resumeSession: { ...resumeSession, label: "T0007 Task worker" } },
        { aiSessionDefaults: roleDefaults },
      )!;
      lifetimes.get(id)?.ready();
      await vi.waitFor(() => expect(lifetimes.has(id)).toBe(false));
      expect(state().piRpc.sessions[id].isConnected).toBe(true);
      expect(
        response.mock.calls
          .map(([, json]) => JSON.parse(json))
          .filter(({ type }) => type.startsWith("set_")),
      ).toEqual(
        expected
          ? [
              expect.objectContaining({
                type: "set_model",
                provider: expected.model.provider,
                modelId: expected.model.id,
              }),
              expect.objectContaining({ type: "set_thinking_level", level: expected.thinking }),
            ]
          : [],
      );
      expect(send).not.toHaveBeenCalled();
    },
  );

  it.each(["model", "thinking"] as const)(
    "preserves the %s default and reports refusals according to the override kind",
    async (kind) => {
      const model = kind === "model";
      const command = model ? "set_model" : "set_thinking_level";
      const defaultModel = model ? overrides.model : null;
      const defaultThinking = model ? null : "high";
      for (const mode of ["default", "override", "rejected override"]) {
        const { actions, state, lifetimes } = setup();
        if (mode === "rejected override") {
          if (model)
            response.mockResolvedValue({
              sessionId: "fixture",
              command,
              success: false,
              error: "Unsupported",
              data: null,
            });
          else ack.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("Unsupported"));
        }
        const id = actions.open(
          {
            overrides:
              mode === "default"
                ? undefined
                : model
                  ? { model: overrides.model }
                  : { thinkingLevel: "high" },
          },
          {
            aiSessionDefaults: {
              ...roleDefaults,
              planner: {
                model:
                  mode === "default"
                    ? defaultModel
                    : model
                      ? { provider: "openai", id: "gpt-4" }
                      : null,
                thinking: mode === "default" ? defaultThinking : model ? null : "off",
              },
            },
          },
        )!;
        await vi.waitFor(() => expect(lifetimes.has(id)).toBe(false), { timeout: 2500 });
        if (model && mode !== "default") {
          const issued = commands(id);
          expect(issued.filter((entry) => entry === "set_model")).toHaveLength(
            mode === "rejected override" ? 2 : 1,
          );
          if (mode === "rejected override") {
            expect(state().uiPrefs.workspaceError).toContain("Unsupported");
            expect(state().harness.piRpcSessionIds).toEqual([]);
            expect(close).toHaveBeenCalledWith(id);
          } else expect(state().harness.piRpcSessionIds).toEqual([7]);
          continue;
        }
        const matching = ack.mock.calls.filter(
          ([sid, json]) => sid === id && JSON.parse(json).type === command,
        );
        expect(matching.map(([, json]) => JSON.parse(json))).toEqual([
          model
            ? { type: "set_model", provider: "openai", modelId: "gpt-5" }
            : { type: "set_thinking_level", level: "high" },
        ]);
        expect(state().harness.piRpcSessionIds).toEqual([7]);
        if (mode === "rejected override") {
          expect(state().uiPrefs.workspaceError).toContain(
            "Pi thinking override high could not be applied",
          );
          expect(close).not.toHaveBeenCalled();
        } else expect(state().uiPrefs.workspaceError).toBeNull();
      }
    },
  );
});
