import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bundledPrompt } from "./fixtures/bundledPrompts";
import { readBundledPromptTemplate } from "../services/promptTemplates";
import { makeReleaseTemplate } from "./factories/epicTaskTemplate";
import { setCreatorOptions } from "../services/creatorOptions";
import { guidedCreateAutostartChosen } from "../store/slices/uiPrefsSlice";
import { startGuidedCreateTaskSession } from "../features/session-launch/state/guidedTaskCreationThunks";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { piRpcSessionRegistered, userLiveSessionChanged } from "../store/slices/harnessSlice";
import { userTabActivated } from "../features/editor/state/tabsSlice";
import {
  cockpitRailPanelSet,
  aiSessionDefaultChanged,
  notificationPush,
  sidebarViewChanged,
} from "../store/slices/uiPrefsSlice";
import { createTestStore } from "./factories/store";
import type { GuidedCreateTaskIntake } from "../features/session-launch/prompts/guidedTaskCreation";
import type { WorkspaceSummary } from "../types";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import type { AppDispatch, RootState } from "../store/store";
import { LIVE_COCKPIT_TAB_ID } from "../shared/editorTabs";
import { reconcileCreatorRequests } from "../features/session-launch/state/creatorRequestThunks";
import { openCreatorSession } from "../features/session-launch/state/openCreatorSession";
import { scanCurrentWorkspace } from "../services/workspace";
import { listEpicTaskTemplates } from "../features/session-launch/adapters/epicTaskTemplates";

const pendingCreatorMock = vi.hoisted(() => vi.fn());
const creatorOperationMock = vi.hoisted(() => vi.fn());
vi.mock("../services/taskCreateSession", () => ({
  pendingCreatorRequests: pendingCreatorMock,
  creatorRequestOperation: creatorOperationMock,
}));
vi.mock("../services/workspace", () => ({ scanCurrentWorkspace: vi.fn() }));
vi.mock("../features/session-launch/adapters/epicTaskTemplates", () => ({
  listEpicTaskTemplates: vi.fn(),
}));

const piRpcStartSessionMock = vi.hoisted(() => vi.fn());
const prepareImagesMock = vi.hoisted(() => vi.fn());
const closeSessionMock = vi.hoisted(() => vi.fn());
const piRpcSendRawMock = vi.hoisted(() => vi.fn());
const piRpcSendRawAndWaitForResponseMock = vi.hoisted(() => vi.fn());
const modelResponse = vi.hoisted(() => vi.fn());
const releaseHold = vi.hoisted(() => vi.fn());
const piRpcSendInputMock = vi.hoisted(() => vi.fn());
const piRpcGetAvailableModelsSnapshotMock = vi.hoisted(() => vi.fn());
const piRpcGetSettingsSnapshotMock = vi.hoisted(() => vi.fn());

vi.mock("../services/creatorOptions", () => ({
  setCreatorOptions: vi.fn(async () => undefined),
}));

vi.mock("../services/promptTemplates", () => ({
  readBundledPromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcStartSession: piRpcStartSessionMock,
  piRpcPrepareGuidedImages: prepareImagesMock,
  piRpcCloseSession: closeSessionMock,
  piRpcSendRaw: piRpcSendRawMock,
  piRpcSendRawAndWaitForResponse: piRpcSendRawAndWaitForResponseMock,
  piRpcSendRawAndWaitForResponsePayload: modelResponse,
  piRpcReleaseLaunchModelHold: releaseHold,
  piRpcSendInput: piRpcSendInputMock,
  piRpcGetAvailableModelsSnapshot: piRpcGetAvailableModelsSnapshotMock,
  piRpcGetSettingsSnapshot: piRpcGetSettingsSnapshotMock,
}));

const workspace: WorkspaceSummary = {
  root: "/workspace",
  repos: [],
  epics: [
    {
      id: "E0007",
      slug: "repohub-gui",
      path: "/workspace/epics/E0007-repohub-gui",
      statusText: "🟡 In progress",
      tasks: [],
    },
  ],
};

const intake: GuidedCreateTaskIntake = {
  idea: "Find rules that only live in prose.",
  category: "improve-architectural-guardrails",
  epicId: "E0007",
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-15T23:00:00.000Z"));
  vi.clearAllMocks();
  piRpcStartSessionMock.mockResolvedValue(42);
  pendingCreatorMock.mockResolvedValue([]);
  creatorOperationMock.mockImplementation(async (_claim, operation) => ({
    status: operation === "claim" ? "claimed" : operation,
    creatorSessionId: "guided-create-task-request-abc",
  }));
  vi.mocked(scanCurrentWorkspace).mockResolvedValue(workspace);
  vi.mocked(listEpicTaskTemplates).mockResolvedValue({ templates: [], diagnostics: [] });
  closeSessionMock.mockResolvedValue(undefined);
  piRpcSendRawMock.mockResolvedValue(undefined);
  piRpcSendRawAndWaitForResponseMock.mockImplementation(async (sessionId: string, json: string) => {
    await piRpcSendRawMock(sessionId, json);
  });
  let active: { provider: string; id: string } | undefined;
  modelResponse.mockImplementation(async (sessionId: string, raw: string) => {
    const { type, provider, modelId } = JSON.parse(raw);
    await piRpcSendRawMock(sessionId, raw);
    if (type === "set_model") active = { provider, id: modelId };
    return { success: true, data: { model: active } };
  });
  releaseHold.mockResolvedValue(undefined);
  piRpcSendInputMock.mockResolvedValue(undefined);
  piRpcGetAvailableModelsSnapshotMock.mockResolvedValue({ models: [] });
  piRpcGetSettingsSnapshotMock.mockResolvedValue({
    settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("startGuidedCreateTaskSession", () => {
  const delegatedRequest = {
    id: "a".repeat(32),
    rpcSessionId: "caller",
    workspaceRoot: workspace.root,
    input: { epicId: "E0007", idea: "a delegated idea" },
  };
  it("applies Planner defaults to delegated Create without inheriting remembered autostart", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "low" }));
    store.dispatch(
      aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "high" }),
    );
    store.dispatch(guidedCreateAutostartChosen(true));
    store.dispatch(
      piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "caller", label: "Caller" }),
    );
    store.dispatch(userLiveSessionChanged(7));
    store.dispatch(
      notificationPush({ id: "unrelated", type: "info", message: "Unrelated notification" }),
    );
    const before = store.getState();
    pendingCreatorMock.mockResolvedValue([delegatedRequest]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(setCreatorOptions).not.toHaveBeenCalled();
    expect(piRpcStartSessionMock).toHaveBeenCalledWith(
      "guided-create-task-request-abc",
      undefined,
      {
        creatorClaim: { sessionId: "caller", requestId: delegatedRequest.id },
        displayType: "creator",
        freshConversation: true,
        taskGuidanceRole: "guided-create",
        creatorEpicId: "E0007",
      },
    );
    const after = store.getState();
    expect(after.harness.liveCockpitSessionId).toBe(7);
    expect(after.tabs).toEqual(before.tabs);
    expect(after.selection).toEqual(before.selection);
    expect(after.uiPrefs.sidebarView).toBe(before.uiPrefs.sidebarView);
    expect(after.uiPrefs.cockpitVisible).toBe(before.uiPrefs.cockpitVisible);
    expect(after.uiPrefs.activeCockpitRailPanel).toBe(before.uiPrefs.activeCockpitRailPanel);
    expect(after.uiPrefs.notifications).toEqual(before.uiPrefs.notifications);
    expect(after.harness.piRpcSessionIdByCockpitId[42]).toBe("guided-create-task-request-abc");
    expect(after.harness.piRpcSessionLabelByCockpitId[42]).toBe("Create task · general task");
    expect(after.harness.piRpcSessionLaunchIdentityByCockpitId[42]).toEqual({
      role: "creator",
      epicId: "E0007",
      createIntake: {
        taskTypeLabel: "general task",
        idea: delegatedRequest.input.idea,
        delegated: { brief: null },
        activityIdentityGeneration: 1,
      },
    });
    expect(piRpcSendRawMock).toHaveBeenCalledWith(
      "guided-create-task-request-abc",
      JSON.stringify({ type: "set_thinking_level", level: "low" }),
    );
    expect(Math.max(...piRpcSendRawMock.mock.invocationCallOrder)).toBeLessThan(
      piRpcSendInputMock.mock.invocationCallOrder[0],
    );
    expect(piRpcSendInputMock).toHaveBeenCalledWith(
      "guided-create-task-request-abc",
      expect.stringContaining(delegatedRequest.input.idea),
    );
    expect(creatorOperationMock).toHaveBeenLastCalledWith(
      { sessionId: "caller", requestId: delegatedRequest.id },
      "started",
    );
  });
  it("keeps the delegated brief out of the creator prompt and preserves the detailed idea", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const brief = "Make the billing overview easier to scan.";
    const idea = "  Preserve <billing> and `quotes`.\nKeep exports unchanged.  ";
    pendingCreatorMock.mockResolvedValue([
      { ...delegatedRequest, input: { ...delegatedRequest.input, idea, brief } },
    ]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    const prompt = piRpcSendInputMock.mock.calls[0][1];
    expect(prompt).toContain(idea.trim());
    expect(prompt).not.toContain(brief);
    expect(
      store.getState().harness.piRpcSessionLaunchIdentityByCockpitId[42]?.createIntake,
    ).toEqual({
      taskTypeLabel: "general task",
      idea,
      delegated: { brief },
      activityIdentityGeneration: 1,
    });
  });

  it("starts with the slug name and passes the hint as separate launch metadata", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    pendingCreatorMock.mockResolvedValue([
      { ...delegatedRequest, input: { ...delegatedRequest.input, slug: "billing-r2" } },
    ]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(store.getState().harness.piRpcSessionLabelByCockpitId[42]).toBe("Create · billing-r2");
    expect(piRpcSendRawMock).toHaveBeenCalledWith(
      "guided-create-task-request-abc",
      JSON.stringify({ type: "set_session_name", name: "Create · billing-r2" }),
    );
    const prompt = piRpcSendInputMock.mock.calls[0][1] as string;
    const hint = "Proposed slug (caller hint, refinable): billing-r2";
    expect(prompt).toContain(hint);
    expect(prompt.indexOf(hint)).toBeLessThan(prompt.indexOf(delegatedRequest.input.idea));
    expect(prompt.match(/billing-r2/g)).toHaveLength(1);
  });
  it("never starts a creator for an invalid slug from the request boundary", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    pendingCreatorMock.mockResolvedValue([
      { ...delegatedRequest, input: { ...delegatedRequest.input, slug: "NOT A SLUG" } },
    ]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(piRpcStartSessionMock).not.toHaveBeenCalled();
    expect(creatorOperationMock).toHaveBeenLastCalledWith(
      { sessionId: "caller", requestId: delegatedRequest.id },
      "rejected",
    );
  });
  it.each([
    ["optimize-ci", "Optimize CI"],
    ["remove-dormant-code", "Remove dormant code"],
    ["epic-retrospective", "Epic retrospective"],
  ])(
    "dispatches a re-read %s request through the ordinary background guided launcher",
    async (taskType, label) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      store.dispatch(guidedCreateAutostartChosen(true));
      const request = JSON.parse(
        JSON.stringify({
          ...delegatedRequest,
          input: { ...delegatedRequest.input, taskType },
        }),
      );
      pendingCreatorMock.mockResolvedValue([request]);
      await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
      expect(piRpcSendInputMock).toHaveBeenCalledTimes(1);
      expect(piRpcSendInputMock).toHaveBeenCalledWith(
        "guided-create-task-request-abc",
        expect.stringContaining(`Task template: ${label}`),
      );
      const prompt = piRpcSendInputMock.mock.calls[0][1] as string;
      expect(prompt).toContain(`Category-specific analysis: ${label}`);
      expect(prompt).toContain(delegatedRequest.input.idea);
      expect(prompt).not.toContain("Autostart implementation — captured operator opt-in");
      expect(setCreatorOptions).not.toHaveBeenCalled();
      expect(creatorOperationMock).toHaveBeenLastCalledWith(
        { sessionId: "caller", requestId: request.id },
        "started",
      );
    },
  );

  it("settles multiple successful requests quietly without removing existing warnings", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(notificationPush({ id: "warning", type: "warning", message: "Keep me" }));
    const before = store.getState();
    const second = { ...delegatedRequest, id: "b".repeat(32) };
    pendingCreatorMock.mockResolvedValue([delegatedRequest, second]);
    creatorOperationMock.mockImplementation(async ({ requestId }) => ({
      status: "claimed",
      creatorSessionId: `creator-${requestId}`,
    }));
    piRpcStartSessionMock.mockResolvedValueOnce(42).mockResolvedValueOnce(43);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(piRpcSendInputMock).toHaveBeenCalledTimes(2);
    for (const [index, request] of [delegatedRequest, second].entries()) {
      expect(store.getState().harness.piRpcSessionIdByCockpitId[42 + index]).toBe(
        `creator-${request.id}`,
      );
      expect(creatorOperationMock).toHaveBeenCalledWith(
        { sessionId: "caller", requestId: request.id },
        "started",
      );
    }
    expect(store.getState().uiPrefs).toEqual(before.uiPrefs);
    expect(store.getState().tabs).toEqual(before.tabs);
    expect(store.getState().selection).toEqual(before.selection);
    expect(store.getState().harness.liveCockpitSessionId).toBe(before.harness.liveCockpitSessionId);
  });
  it.each([
    ["timely refusal", true, false, 0],
    ["late or untimed refusal", undefined, false, 1],
    ["unrecorded outcome", undefined, true, 1],
  ] as const)(
    "handles a prelaunch %s",
    async (_label, refusedDuringHelperWait, writeFailed, warnings) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      pendingCreatorMock.mockResolvedValue([
        {
          ...delegatedRequest,
          input: { ...delegatedRequest.input, epicId: "E9999", taskType: "epic-retrospective" },
        },
      ]);
      creatorOperationMock.mockImplementation(async ({ requestId }, operation) => {
        if (operation === "rejected" && writeFailed) throw new Error("Outcome not recorded");
        return {
          status: operation === "claim" ? "claimed" : "rejected",
          creatorSessionId: `creator-${requestId}`,
          refusedDuringHelperWait,
        };
      });
      await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
      expect(piRpcStartSessionMock).not.toHaveBeenCalled();
      expect(piRpcSendInputMock).not.toHaveBeenCalled();
      expect(creatorOperationMock).toHaveBeenLastCalledWith(
        { sessionId: "caller", requestId: delegatedRequest.id },
        "rejected",
      );
      expect(store.getState().uiPrefs.notifications).toHaveLength(warnings);
    },
  );

  it("captures delegated planning preferences and Autostart without writing global defaults", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const prefs = store.getState().uiPrefs;
    const planning = { model: { provider: "openai", id: "planning" }, thinkingLevel: "high" };
    pendingCreatorMock.mockResolvedValue([
      {
        ...delegatedRequest,
        input: {
          ...delegatedRequest.input,
          autostartImplementation: true,
          planningOverrides: planning,
        },
      },
    ]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(setCreatorOptions).toHaveBeenCalledWith(
      "guided-create-task-request-abc",
      true,
      undefined,
    );
    expect(
      piRpcSendRawMock.mock.calls.some(([, raw]) => String(raw).includes('"modelId":"planning"')),
    ).toBe(true);
    expect(store.getState().uiPrefs.aiSessionDefaults).toEqual(prefs.aiSessionDefaults);
  });
  it("resolves trusted epic presets and rejects unavailable presets before native startup", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    pendingCreatorMock.mockResolvedValue([
      { ...delegatedRequest, input: { ...delegatedRequest.input, taskType: "epic:E0007:missing" } },
    ]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(listEpicTaskTemplates).toHaveBeenCalledWith(workspace.root, "E0007");
    expect(piRpcStartSessionMock).not.toHaveBeenCalled();
    expect(creatorOperationMock).toHaveBeenLastCalledWith(
      { sessionId: "caller", requestId: delegatedRequest.id },
      "rejected",
    );
    expect(store.getState().uiPrefs.notifications).toContainEqual({
      id: `creator-request-${delegatedRequest.id}`,
      type: "warning",
      message: expect.stringContaining("was not launched (rejected before launch)"),
    });
    expect(store.getState().uiPrefs.notifications[0].message).toContain(
      "guided-create-task-request-abc and the retained request; do not blindly retry",
    );
    vi.mocked(listEpicTaskTemplates).mockResolvedValue({
      templates: [makeReleaseTemplate(workspace.root, "E0007")],
      diagnostics: [],
    });
    const template = makeReleaseTemplate(workspace.root, "E0007");
    pendingCreatorMock.mockResolvedValue([
      { ...delegatedRequest, input: { ...delegatedRequest.input, taskType: template.id } },
    ]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(piRpcSendInputMock).toHaveBeenCalled();
  });
  it("does not launch duplicate claims or foreign workspaces, and retains uncertain send identity", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    pendingCreatorMock.mockResolvedValue([delegatedRequest]);
    creatorOperationMock.mockResolvedValueOnce({ status: "already-consumed" });
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(piRpcStartSessionMock).not.toHaveBeenCalled();
    pendingCreatorMock.mockResolvedValue([{ ...delegatedRequest, workspaceRoot: "/foreign" }]);
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(piRpcStartSessionMock).not.toHaveBeenCalled();
    pendingCreatorMock.mockResolvedValue([delegatedRequest]);
    piRpcSendInputMock.mockRejectedValueOnce(new Error("uncertain send"));
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(creatorOperationMock).toHaveBeenLastCalledWith(
      { sessionId: "caller", requestId: delegatedRequest.id },
      "uncertain",
    );
    expect(piRpcStartSessionMock).toHaveBeenCalledOnce();
    expect(closeSessionMock).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.notifications).toEqual([
      {
        id: `creator-request-${delegatedRequest.id}`,
        type: "warning",
        message: expect.stringContaining("has an uncertain outcome"),
      },
    ]);
    expect(store.getState().uiPrefs.notifications[0].message).toContain(
      "guided-create-task-request-abc and the retained request; do not blindly retry",
    );
  });
  it("isolates a refused claim and words warnings from the native settlement", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const revoked = { ...delegatedRequest, id: "c".repeat(32) };
    pendingCreatorMock.mockResolvedValue([revoked, delegatedRequest]);
    creatorOperationMock.mockImplementation(async ({ requestId }, operation) => {
      if (requestId === revoked.id) throw new Error("Creator origin revoked");
      return { status: operation === "claim" ? "claimed" : operation, creatorSessionId: "s" };
    });
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(piRpcStartSessionMock).toHaveBeenCalledOnce();
    expect(creatorOperationMock).toHaveBeenLastCalledWith(
      { sessionId: "caller", requestId: delegatedRequest.id },
      "started",
    );
    expect(store.getState().uiPrefs.notifications).toEqual([]);

    const revokedMessage =
      "Creator origin revoked by a conversation identity change (fork/new/switch) before any claim; no creator was launched for this request.";
    pendingCreatorMock.mockResolvedValue([delegatedRequest]);
    vi.mocked(scanCurrentWorkspace).mockRejectedValueOnce(new Error("private /path detail"));
    creatorOperationMock.mockImplementation(async (_claim, operation) =>
      operation === "claim"
        ? { status: "claimed", creatorSessionId: "s" }
        : { status: "rejected", creatorSessionId: "s", message: revokedMessage },
    );
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    const [warning] = store.getState().uiPrefs.notifications;
    expect(warning.message).toContain("was not launched (rejected before launch)");
    expect(warning.message).toContain("no creator was launched for this request");
    expect(warning.message).not.toContain("/path");

    creatorOperationMock.mockImplementation(async (_claim, operation) => {
      if (operation === "claim") return { status: "claimed", creatorSessionId: "s" };
      throw new Error("settlement unavailable");
    });
    piRpcSendInputMock.mockRejectedValueOnce(new Error("uncertain send"));
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(store.getState().uiPrefs.notifications).toEqual([
      expect.objectContaining({ message: expect.stringContaining("has an unrecorded outcome") }),
    ]);
  });
  it.each([true, false])(
    "stops a refused delegated model after two attempts (closure confirmed: %s)",
    async (closed) => {
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      pendingCreatorMock.mockResolvedValue([
        {
          ...delegatedRequest,
          input: {
            ...delegatedRequest.input,
            planningOverrides: { model: { provider: "openai", id: "unavailable" } },
          },
        },
      ]);
      modelResponse.mockResolvedValue({ success: false, error: "Model not found", data: null });
      if (!closed) closeSessionMock.mockRejectedValueOnce(new Error("close failed"));
      creatorOperationMock.mockImplementation(async (_claim, operation, reason) => ({
        status: operation === "claim" ? "claimed" : operation,
        creatorSessionId: "guided-create-task-request-abc",
        message: operation === "model-refused" ? `${reason} A new request is safe.` : undefined,
      }));
      const settled = store
        .dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root }))
        .unwrap();
      const attempts = () =>
        modelResponse.mock.calls.filter(([, raw]) => JSON.parse(raw).type === "set_model");
      await vi.advanceTimersByTimeAsync(0);
      expect(attempts()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(1500);
      await settled;
      expect(attempts()).toHaveLength(2);
      expect(piRpcSendInputMock).not.toHaveBeenCalled();
      expect(releaseHold).not.toHaveBeenCalled();
      expect(closeSessionMock).toHaveBeenCalledExactlyOnceWith("guided-create-task-request-abc");
      expect(store.getState().harness.piRpcSessionIdByCockpitId[42]).toBeUndefined();
      const warning = store.getState().uiPrefs.notifications[0]?.message;
      expect(warning).toContain("Model not found");
      expect(warning).toContain(closed ? "A new request is safe" : "Could not confirm closure");
      expect(creatorOperationMock.mock.calls.at(-1)?.[1]).toBe(
        closed ? "model-refused" : "uncertain",
      );
    },
  );
  it("retains a warning when native started settlement fails", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    pendingCreatorMock.mockResolvedValue([delegatedRequest]);
    creatorOperationMock.mockImplementation(async (_claim, operation) => {
      if (operation === "started") throw new Error("settlement unavailable");
      return { status: "claimed", creatorSessionId: "guided-create-task-request-abc" };
    });
    await store.dispatch(reconcileCreatorRequests({ workspaceRoot: workspace.root })).unwrap();
    expect(creatorOperationMock).toHaveBeenLastCalledWith(
      { sessionId: "caller", requestId: delegatedRequest.id },
      "uncertain",
    );
    expect(store.getState().uiPrefs.notifications).toEqual([
      {
        id: `creator-request-${delegatedRequest.id}`,
        type: "warning",
        message: expect.stringContaining("has an uncertain outcome"),
      },
    ]);
    expect(piRpcStartSessionMock).toHaveBeenCalledOnce();
    expect(closeSessionMock).not.toHaveBeenCalled();
  });
  it("rejects stale Open targets and suppresses follow-ups after workspace replacement", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    expect(
      store.dispatch(
        openCreatorSession(
          {
            workspaceRoot: workspace.root,
            rpcSessionId: "missing",
            cockpitSessionId: 42,
          },
          vi.fn(),
        ),
      ),
    ).toBe(false);
    expect(store.getState().harness.liveCockpitSessionId).not.toBe(42);
    piRpcStartSessionMock.mockImplementationOnce(async () => {
      store.dispatch(workspaceLoaded({ ...workspace, root: "/new" }));
      return 42;
    });
    await store.dispatch(
      startGuidedCreateTaskSession({
        intake,
        delegation: {
          claim: { sessionId: "caller", requestId: "a".repeat(32) },
          rpcSessionId: "creator",
          workspaceRoot: workspace.root,
        },
      }),
    );
    expect(piRpcSendInputMock).not.toHaveBeenCalled();
    expect(piRpcSendRawMock).not.toHaveBeenCalled();
    expect(store.getState().harness.piRpcSessionIdByCockpitId[42]).toBeUndefined();
  });
  const image = {
    id: "original",
    name: "screen.png",
    mimeType: "image/png",
    byteSize: 3,
    tempPath: "/temp/composer.png",
  };
  const staged = { ...image, id: "session-copy", tempPath: "/temp/session-copy.png" };
  it("sends session-owned refs with matching prompt and unchanged opt-in consent", async () => {
    prepareImagesMock.mockResolvedValueOnce([staged]);
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const result = await store
      .dispatch(
        startGuidedCreateTaskSession({
          intake: { ...intake, idea: "", images: [image], autostartImplementation: true },
        }),
      )
      .unwrap();
    expect(prepareImagesMock).toHaveBeenCalledWith(result.rpcSessionId, [image]);
    expect(piRpcSendInputMock).toHaveBeenCalledWith(result.rpcSessionId, result.prompt, [
      { tempPath: staged.tempPath, mimeType: staged.mimeType },
    ]);
    expect(result.prompt).toContain("No written idea");
    expect(result.prompt).toContain(staged.tempPath);
    expect(result.prompt).not.toContain(image.tempPath);
    expect(result.prompt).toContain("`task/task-create.md` → Create a new task");
    expect(setCreatorOptions).toHaveBeenCalledWith(result.rpcSessionId, true, undefined);
    expect(closeSessionMock).not.toHaveBeenCalled();
  });
  it.each(["guided-create-image-retention", "guided-create-autostart-handoff"] as const)(
    "rejects missing %s during preflight without starting a session",
    async (failedId) => {
      vi.mocked(readBundledPromptTemplate).mockImplementation(async (id) => {
        if (id === failedId) throw new Error("native asset unavailable");
        return bundledPrompt(id);
      });
      const store = createTestStore();
      store.dispatch(workspaceLoaded(workspace));
      try {
        const result = await store.dispatch(startGuidedCreateTaskSession({ intake }));
        expect(result.type).toContain("rejected");
        expect(piRpcStartSessionMock).not.toHaveBeenCalled();
        expect(prepareImagesMock).not.toHaveBeenCalled();
        expect(piRpcSendInputMock).not.toHaveBeenCalled();
        expect(setCreatorOptions).not.toHaveBeenCalled();
      } finally {
        vi.mocked(readBundledPromptTemplate).mockImplementation(async (id) => bundledPrompt(id));
      }
    },
  );
  it("closes newly owned session on staging failure without send or consent", async () => {
    prepareImagesMock.mockRejectedValueOnce(new Error("private image bytes"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const result = await store.dispatch(
      startGuidedCreateTaskSession({
        intake: { ...intake, images: [image], autostartImplementation: true },
      }),
    );
    expect(result.type).toContain("rejected");
    expect(JSON.stringify(result.payload)).not.toContain("private image bytes");
    expect(closeSessionMock).toHaveBeenCalledOnce();
    expect(piRpcSendInputMock).not.toHaveBeenCalled();
    expect(setCreatorOptions).not.toHaveBeenCalled();
  });
  it("preserves uncertain send and reports non-retryable launch identity", async () => {
    prepareImagesMock.mockResolvedValueOnce([staged]);
    piRpcSendInputMock.mockRejectedValueOnce(new Error("transport unavailable"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const result = await store.dispatch(
      startGuidedCreateTaskSession({ intake: { ...intake, images: [image] } }),
    );
    expect(result.payload).toMatchObject({
      startedSessionId: "guided-create-task-20260615-230000Z",
    });
    expect(closeSessionMock).not.toHaveBeenCalled();
    expect(piRpcStartSessionMock).toHaveBeenCalledOnce();
    expect(store.getState().harness.piRpcSessionIdByCockpitId[42]).toBe(
      "guided-create-task-20260615-230000Z",
    );
    expect(setCreatorOptions).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      false,
      undefined,
    );
  });
  it("dispatches the pilot snapshot and custom session label without authorizing autostart", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const epicTemplate = makeReleaseTemplate(workspace.root, "E0007");
    const payload = await store
      .dispatch(
        startGuidedCreateTaskSession({
          intake: {
            ...intake,
            category: epicTemplate.id,
            epicTemplate,
          },
        }),
      )
      .unwrap();
    expect(payload.prompt).toContain(epicTemplate.guidance);
    expect(piRpcSendInputMock).toHaveBeenCalledWith(payload.rpcSessionId, payload.prompt);
    expect(piRpcSendRawAndWaitForResponseMock).toHaveBeenCalledWith(
      payload.rpcSessionId,
      JSON.stringify({
        type: "set_session_name",
        name: "Create task · Full release of Pivan",
      }),
      ["set_session_name"],
    );
    expect(setCreatorOptions).toHaveBeenCalledWith(payload.rpcSessionId, false, undefined);
    expect(payload.prompt).not.toContain("pivan-harness task-start");
  });
  it("dispatches type guidance for a blank built-in idea without images or autostart", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const payload = await store
      .dispatch(
        startGuidedCreateTaskSession({
          intake: { ...intake, idea: " \n ", category: "remove-dormant-code" },
        }),
      )
      .unwrap();
    expect(
      store.getState().harness.piRpcSessionLaunchIdentityByCockpitId[payload.cockpitSessionId]
        ?.createIntake,
    ).toEqual({ taskTypeLabel: "Remove dormant code", idea: "", activityIdentityGeneration: 1 });
    expect(payload.prompt).toContain(
      "Use the selected task type's guidance to begin clarification",
    );
    expect(payload.prompt).not.toContain("Inspect the attached screenshots");
    expect(piRpcSendInputMock).toHaveBeenCalledWith(payload.rpcSessionId, payload.prompt);
    expect(setCreatorOptions).toHaveBeenCalledWith(payload.rpcSessionId, false, undefined);
  });
  it("rejects a foreign pilot before creating a session or configuring consent", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const epicTemplate = makeReleaseTemplate("/foreign", "E0007");
    await expect(
      store
        .dispatch(
          startGuidedCreateTaskSession({
            intake: {
              ...intake,
              category: epicTemplate.id,
              epicTemplate,
              autostartImplementation: true,
            },
          }),
        )
        .unwrap(),
    ).rejects.toBeTruthy();
    expect(piRpcStartSessionMock).not.toHaveBeenCalled();
    expect(setCreatorOptions).not.toHaveBeenCalled();
    expect(piRpcSendInputMock).not.toHaveBeenCalled();
  });
  it("captures session consent before the prompt, independently of later global preferences", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const payload = await store
      .dispatch(
        startGuidedCreateTaskSession({ intake: { ...intake, autostartImplementation: true } }),
      )
      .unwrap();
    expect(setCreatorOptions).toHaveBeenCalledWith(payload.rpcSessionId, true, undefined);
    expect(vi.mocked(setCreatorOptions).mock.invocationCallOrder[0]).toBeLessThan(
      piRpcSendInputMock.mock.invocationCallOrder[0],
    );
    store.dispatch(guidedCreateAutostartChosen(false));
    expect(setCreatorOptions).toHaveBeenCalledTimes(1);
    expect(payload.prompt).not.toContain("pivan-harness task-start");
    expect(payload.prompt).toContain("after your turn ends");
    expect(payload.prompt).toContain("Never write that ticket again");
  });

  it("sends the chosen assistant before the first prompt even without Autostart and preserves fallback warning", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const warning =
      "That epic assistant is no longer available. Duty will look after the task if it is on.";
    vi.mocked(setCreatorOptions).mockResolvedValueOnce(warning);
    const payload = await store
      .dispatch(
        startGuidedCreateTaskSession({
          intake: { ...intake, assistantId: "chosen-assistant", autostartImplementation: false },
        }),
      )
      .unwrap();
    expect(setCreatorOptions).toHaveBeenCalledWith(payload.rpcSessionId, false, "chosen-assistant");
    expect(vi.mocked(setCreatorOptions).mock.invocationCallOrder[0]).toBeLessThan(
      piRpcSendInputMock.mock.invocationCallOrder[0],
    );
    expect(payload.prompt).not.toContain("chosen-assistant");
    expect(store.getState().uiPrefs.workspaceError).toContain(warning);
  });

  it("preserves ticket creation and exposes manual recovery on incompatible app/runtime", async () => {
    vi.mocked(setCreatorOptions).mockRejectedValueOnce(new Error("unsupported"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    await store
      .dispatch(
        startGuidedCreateTaskSession({ intake: { ...intake, autostartImplementation: true } }),
      )
      .unwrap();
    expect(piRpcSendInputMock).toHaveBeenCalledTimes(1);
    expect(store.getState().uiPrefs.workspaceError).toContain("manual Start");
  });

  it("starts a Pi RPC session, registers it, names it, and selects the live session", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));

    const payload = await (store.dispatch as AppDispatch)(
      startGuidedCreateTaskSession({ intake: { ...intake, idea: `  ${intake.idea}\n` } }),
    ).unwrap();

    expect(payload).toMatchObject({
      rpcSessionId: "guided-create-task-20260615-230000Z",
      cockpitSessionId: 42,
    });
    expect(payload.prompt).toContain("Task template: Improve architectural guardrails");
    expect(payload.prompt).not.toContain("pivan-harness task-start");
    expect(setCreatorOptions).toHaveBeenCalledWith(payload.rpcSessionId, false, undefined);
    expect(payload.prompt).toContain("Existing epic E0007-repohub-gui");

    expect(piRpcStartSessionMock).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      undefined,
      {
        displayType: "creator",
        freshConversation: true,
        taskGuidanceRole: "guided-create",
        creatorEpicId: "E0007",
      },
    );
    expect(piRpcSendRawAndWaitForResponseMock).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      JSON.stringify({
        type: "set_session_name",
        name: "Create task · Improve architectural guardrails",
      }),
      ["set_session_name"],
    );
    expect(piRpcSendInputMock).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      expect.stringContaining("```text\nFind rules that only live in prose.\n```"),
    );

    const state = store.getState() as RootState;
    expect(state.piRpc.sessions["guided-create-task-20260615-230000Z"]?.status).toBe("running");
    expect(
      state.piRpc.sessions["guided-create-task-20260615-230000Z"]?.activityLog.some(
        (entry: PiRpcActivityEntry) =>
          entry.type === "initial-prompt" && entry.cockpitSessionId === 42,
      ),
    ).toBe(true);
    expect(state.harness.piRpcSessionIdByCockpitId[42]).toBe("guided-create-task-20260615-230000Z");
    expect(state.harness.piRpcSessionLabelByCockpitId[42]).toBe(
      "Create task · Improve architectural guardrails",
    );
    expect(state.harness.piRpcSessionLaunchIdentityByCockpitId[42]).toEqual({
      role: "creator",
      epicId: "E0007",
      createIntake: {
        taskTypeLabel: "Improve architectural guardrails",
        idea: intake.idea,
        activityIdentityGeneration: 1,
      },
    });
    expect(state.harness.liveCockpitSessionId).toBe(42);
    expect(state.uiPrefs.workspaceError).toBeNull();
  });

  it("lands an explicit Create task launch in Sidebar Pi Sessions and Cockpit Session over an existing Pi tab", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(
      piRpcSessionRegistered({
        cockpitSessionId: 7,
        rpcSessionId: "pi-session-existing",
        label: "Existing Pi",
      }),
    );
    store.dispatch(userLiveSessionChanged(7));
    store.dispatch(sidebarViewChanged("project"));
    store.dispatch(cockpitRailPanelSet("trace"));
    store.dispatch(userTabActivated("project-file:/workspace/README.md"));

    await (store.dispatch as AppDispatch)(startGuidedCreateTaskSession({ intake })).unwrap();

    const state = store.getState() as RootState;
    expect(state.harness.liveCockpitSessionId).toBe(42);
    expect(state.uiPrefs.sidebarView).toBe("pi-sessions");
    expect(state.uiPrefs.cockpitVisible).toBe(true);
    expect(state.uiPrefs.activeCockpitRailPanel).toBe("session");
    expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
  });

  it("preserves later navigation while registering and warning about a guided launch", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(userLiveSessionChanged(7));
    store.dispatch(sidebarViewChanged("project"));
    store.dispatch(cockpitRailPanelSet("trace"));
    const file = "project-file:/workspace/README.md";
    piRpcStartSessionMock.mockImplementationOnce(async () => {
      store.dispatch(userTabActivated(file));
      return 42;
    });
    vi.mocked(setCreatorOptions).mockRejectedValueOnce(new Error("unsupported"));

    const result = await store
      .dispatch(
        startGuidedCreateTaskSession({
          intake: { ...intake, autostartImplementation: true },
        }),
      )
      .unwrap();

    const state = store.getState();
    expect(state.harness.liveCockpitSessionId).toBe(7);
    expect(state.harness.piRpcSessionIdByCockpitId[42]).toBe(result.rpcSessionId);
    expect(state.tabs.activeTabId).toBe(file);
    expect(state.uiPrefs).toMatchObject({
      sidebarView: "project",
      activeCockpitRailPanel: "trace",
      cockpitVisible: false,
      workspaceError: expect.stringContaining("manual Start"),
    });
    expect(state.piRpc.sessions[result.rpcSessionId].status).toBe("running");
    expect(state.piRpc.sessions[result.rpcSessionId].activityLog).toContainEqual(
      expect.objectContaining({ type: "initial-prompt", cockpitSessionId: 42 }),
    );
    expect(piRpcSendInputMock).toHaveBeenCalledWith(result.rpcSessionId, result.prompt);
  });

  it("retains connected landing and prompt facts when prompt transport rejects", async () => {
    piRpcSendInputMock.mockRejectedValueOnce(new Error("prompt rejected"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const result = await store.dispatch(startGuidedCreateTaskSession({ intake }));
    expect(result.type).toBe("guidedTaskCreation/startSession/rejected");
    const state = store.getState();
    expect(state.harness.piRpcSessionIdByCockpitId[42]).toBe("guided-create-task-20260615-230000Z");
    expect(state.harness.piRpcSessionLabelByCockpitId[42]).toBe(
      "Create task · Improve architectural guardrails",
    );
    expect(state.harness.liveCockpitSessionId).toBe(42);
    expect(state.tabs.activeTabId).toBe(LIVE_COCKPIT_TAB_ID);
    expect(
      state.piRpc.sessions["guided-create-task-20260615-230000Z"].activityLog.some(
        (entry) => entry.type === "initial-prompt",
      ),
    ).toBe(true);
    expect(state.uiPrefs.workspaceError).toBe(
      "Failed to start guided task creation: prompt rejected",
    );
  });

  it("applies a saved default model before sending the guided initial prompt", async () => {
    piRpcGetAvailableModelsSnapshotMock.mockResolvedValueOnce({
      models: [{ provider: "openai", id: "gpt-5" }],
    });
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(
      aiSessionDefaultChanged({
        role: "planner",
        field: "model",
        value: { provider: "openai", id: "gpt-5" },
      }),
    );
    store.dispatch(
      aiSessionDefaultChanged({
        role: "implementation",
        field: "model",
        value: { provider: "openai", id: "worker" },
      }),
    );

    await (store.dispatch as AppDispatch)(startGuidedCreateTaskSession({ intake })).unwrap();

    expect(piRpcSendRawMock).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      JSON.stringify({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
    );
    const rawOrders = piRpcSendRawMock.mock.invocationCallOrder;
    const inputOrder = piRpcSendInputMock.mock.invocationCallOrder[0];
    expect(Math.max(...rawOrders)).toBeLessThan(inputOrder);
    expect((store.getState() as RootState).uiPrefs.workspaceError).toBeNull();
  });

  it("applies Planner thinking before the guided initial prompt", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "high" }));
    store.dispatch(
      aiSessionDefaultChanged({ role: "implementation", field: "thinking", value: "low" }),
    );

    await (store.dispatch as AppDispatch)(startGuidedCreateTaskSession({ intake })).unwrap();

    expect(piRpcSendRawMock).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
    const rawOrders = piRpcSendRawMock.mock.invocationCallOrder;
    const inputOrder = piRpcSendInputMock.mock.invocationCallOrder[0];
    expect(Math.max(...rawOrders)).toBeLessThan(inputOrder);
    expect((store.getState() as RootState).uiPrefs.workspaceError).toBeNull();
  });

  it("sends no thinking command when the saved default thinking level is cleared", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));

    await (store.dispatch as AppDispatch)(startGuidedCreateTaskSession({ intake })).unwrap();

    const rawPayloads = piRpcSendRawMock.mock.calls.map(([, payload]) => payload);
    expect(rawPayloads.some((payload) => payload.includes("set_thinking_level"))).toBe(false);
  });

  it("rejects and sets a workspace error when the workspace summary is missing", async () => {
    const store = createTestStore();

    const result = await (store.dispatch as AppDispatch)(startGuidedCreateTaskSession({ intake }));

    expect(result.type).toBe("guidedTaskCreation/startSession/rejected");
    expect(result.payload).toBe(
      "Failed to start guided task creation: Workspace summary is not loaded.",
    );
    expect((store.getState() as RootState).uiPrefs.workspaceError).toBe(
      "Failed to start guided task creation: Workspace summary is not loaded.",
    );
    expect(piRpcStartSessionMock).not.toHaveBeenCalled();
    expect(piRpcSendRawMock).not.toHaveBeenCalled();
    expect(piRpcSendInputMock).not.toHaveBeenCalled();
  });

  it("rejects and records the formatted Pi RPC start failure without registering success", async () => {
    piRpcStartSessionMock.mockRejectedValueOnce(new Error("native launch failed"));
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));

    const result = await (store.dispatch as AppDispatch)(startGuidedCreateTaskSession({ intake }));

    expect(result.type).toBe("guidedTaskCreation/startSession/rejected");
    expect(result.payload).toBe("Failed to start guided task creation: native launch failed");
    const state = store.getState() as RootState;
    expect(state.uiPrefs.workspaceError).toBe(
      "Failed to start guided task creation: native launch failed",
    );
    expect(piRpcSendRawMock).not.toHaveBeenCalled();
    expect(piRpcSendInputMock).not.toHaveBeenCalled();
    expect(state.harness.piRpcSessionIdByCockpitId[42]).toBeUndefined();
    expect(state.harness.liveCockpitSessionId).toBeNull();
    expect(state.piRpc.sessions["guided-create-task-20260615-230000Z"]?.status).toBe("connecting");
  });

  it("applies an explicit model override before the prompt and skips the saved default", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(
      aiSessionDefaultChanged({
        role: "planner",
        field: "model",
        value: { provider: "openai", id: "gpt-5" },
      }),
    );

    await (store.dispatch as AppDispatch)(
      startGuidedCreateTaskSession({
        intake,
        sessionOverrides: { model: { provider: "anthropic", id: "claude-opus" } },
      }),
    ).unwrap();

    const rawPayloads = piRpcSendRawMock.mock.calls.map(([, payload]) => payload);
    expect(rawPayloads.map((payload) => JSON.parse(payload))).toContainEqual(
      expect.objectContaining({ type: "set_model", provider: "anthropic", modelId: "claude-opus" }),
    );
    expect(piRpcGetAvailableModelsSnapshotMock).not.toHaveBeenCalled();
    const modelOrder =
      piRpcSendRawMock.mock.invocationCallOrder[
        piRpcSendRawMock.mock.calls.findIndex(([, payload]) => payload.includes("set_model"))
      ];
    expect(modelOrder).toBeLessThan(piRpcSendInputMock.mock.invocationCallOrder[0]);
    expect((store.getState() as RootState).uiPrefs.workspaceError).toBeNull();
  });

  it("applies an explicit thinking override before the prompt and skips the saved default", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    store.dispatch(aiSessionDefaultChanged({ role: "planner", field: "thinking", value: "high" }));

    await (store.dispatch as AppDispatch)(
      startGuidedCreateTaskSession({
        intake,
        sessionOverrides: { thinkingLevel: "low" },
      }),
    ).unwrap();

    const rawPayloads = piRpcSendRawMock.mock.calls.map(([, payload]) => payload);
    expect(rawPayloads).toContain(JSON.stringify({ type: "set_thinking_level", level: "low" }));
    expect(rawPayloads).not.toContain(
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
    const thinkingOrder =
      piRpcSendRawMock.mock.invocationCallOrder[
        piRpcSendRawMock.mock.calls.findIndex(([, payload]) =>
          payload.includes("set_thinking_level"),
        )
      ];
    expect(thinkingOrder).toBeLessThan(piRpcSendInputMock.mock.invocationCallOrder[0]);
    expect((store.getState() as RootState).uiPrefs.workspaceError).toBeNull();
  });

  it("applies both selected overrides before the initial guided prompt", async () => {
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));

    await (store.dispatch as AppDispatch)(
      startGuidedCreateTaskSession({
        intake,
        sessionOverrides: {
          model: { provider: "openai", id: "gpt-5" },
          thinkingLevel: "high",
        },
      }),
    ).unwrap();

    expect(modelResponse.mock.calls.map(([, raw]) => JSON.parse(raw)).slice(-2)).toEqual([
      expect.objectContaining({ type: "set_model", provider: "openai", modelId: "gpt-5" }),
      expect.objectContaining({ type: "get_state" }),
    ]);
    expect(piRpcSendRawMock).toHaveBeenCalledWith(
      "guided-create-task-20260615-230000Z",
      JSON.stringify({ type: "set_thinking_level", level: "high" }),
    );
    const rawOrder = piRpcSendRawMock.mock.invocationCallOrder;
    const inputOrder = piRpcSendInputMock.mock.invocationCallOrder[0];
    expect(Math.max(...rawOrder)).toBeLessThan(inputOrder);
    expect((store.getState() as RootState).uiPrefs.workspaceError).toBeNull();
  });

  it("shows the Pi refusal and leaves no session or prompt for a manual Create", async () => {
    modelResponse.mockResolvedValue({ success: false, error: "No API key for openai", data: null });
    const store = createTestStore();
    store.dispatch(workspaceLoaded(workspace));
    const launch = store.dispatch(
      startGuidedCreateTaskSession({
        intake,
        sessionOverrides: { model: { provider: "openai", id: "gpt-5" } },
      }),
    );
    await vi.advanceTimersByTimeAsync(1500);
    expect(startGuidedCreateTaskSession.rejected.match(await launch)).toBe(true);
    expect(piRpcSendInputMock).not.toHaveBeenCalled();
    expect(store.getState().piRpc.sessions["guided-create-task-20260615-230000Z"]).toBeUndefined();
    expect(store.getState().uiPrefs.workspaceError).toContain("No API key for openai");
  });
});
