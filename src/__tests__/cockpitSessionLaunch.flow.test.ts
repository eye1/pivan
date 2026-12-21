import { describe, expect, it, vi } from "vitest";
import { launchCockpitSession } from "../features/cockpit/application/cockpitSessionLaunch";
import {
  hasFrictionProposalOrigin,
  matchesCockpitLaunchOrigin,
  matchFrictionProposalEntry,
} from "../features/cockpit/domain/cockpitLaunchOrigins";
import { buildCockpitFrictionProposalPrompt } from "../features/cockpit/model/cockpitFrictionProposalPrompt";
import {
  buildRequiredCockpitWidgetAnalysisPrompt,
  type CockpitAnalysisWidget,
} from "../features/cockpit/model/cockpitWidgetAnalysisPrompt";
import { selectFrictionProposalFacts } from "../features/cockpit/state/cockpitLaunchSelectors";
import { selectCockpitFriction } from "../features/cockpit/state/cockpitSelectors";
import {
  activityLoaded,
  sessionConnecting,
  sessionPathUpdated,
  sessionRemoved,
} from "../features/session-interaction/state/piRpcSlice";
import { selectPiRpcActivityLogForSession } from "../features/session-interaction/state/piRpcSelectors";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  piRpcSessionRegistered,
  piRpcSessionUnregistered,
  userLiveSessionChanged,
} from "../store/slices/harnessSlice";
import { cockpitContentLoaded, taskRemembered } from "../store/slices/sessionsSlice";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { createTestStore, makePivanWorkspaceWithTasks, makeTaskSummary } from "./factories/index";
import { deferred } from "./factories/sessionEventAdapterHarness";
import { bundledPrompt } from "./fixtures/bundledPrompts";

type Kind = "widget" | "friction";
const taskPath = "/ws/epics/E0005-pivan/T2266-source";
const selected = { sourceIndex: 0, heading: "2026-12-16 10:00 — Selected", body: "Refreshed" };
const example: PiRpcActivityEntry = {
  type: "tool-result",
  toolUseId: "failed",
  toolName: "bash",
  content: "cat: gone.txt: No such file or directory",
  ts: 1,
  isError: true,
};

function setup(
  kind: Kind,
  {
    taskless = false,
    widget = "wastedToolCalls",
  }: {
    taskless?: boolean;
    widget?: CockpitAnalysisWidget;
  } = {},
) {
  const store = createTestStore();
  const { dispatch, getState } = store;
  const workspace = makePivanWorkspaceWithTasks([makeTaskSummary({ path: taskPath })]);
  dispatch(workspaceLoaded(workspace));
  dispatch(sessionConnecting("source"));
  dispatch(piRpcSessionRegistered({ rpcSessionId: "source", cockpitSessionId: 1 }));
  dispatch(userLiveSessionChanged(1));
  dispatch(taskRemembered({ sessionId: 1, taskPath }));
  dispatch(sessionPathUpdated({ sessionId: "source", sessionPath: "/source.jsonl" }));
  dispatch(activityLoaded({ sessionId: "source", entries: [example] }));
  function loadFriction(body: string, frictionPath = `${taskPath}/friction.md`) {
    dispatch(
      cockpitContentLoaded({
        sessionId: 1,
        checklistPath: `${taskPath}/checklist.md`,
        checklistContent: "# Task",
        tracePath: null,
        traceContent: null,
        planPath: null,
        planContent: null,
        frictionPath,
        frictionContent: `### ${selected.heading}\n${body}`,
      }),
    );
  }
  loadFriction(selected.body);
  const facts = selectFrictionProposalFacts(getState());
  if (!hasFrictionProposalOrigin(facts)) throw new Error("Missing fixture origin");
  const origin = taskless ? { ...facts, taskPath: null } : facts;
  const attempt = { generation: 1, submitting: false };
  let pending: { generation: number } | null = { generation: 1 };
  const cancel = () => {
    attempt.generation += 1;
    pending = null;
  };
  const template = bundledPrompt(
    kind === "widget" ? "cockpit-widget-analysis" : "cockpit-friction-proposal",
  );
  const messages = {
    stale: `${kind}: stale`,
    template: `${kind}: template`,
    launch: `${kind}: launch`,
  };
  let canOpen = true;
  const readCurrentOrigin = vi.fn(() => {
    const state = getState();
    const current = selectFrictionProposalFacts(state);
    if (!canOpen) return null;
    if (kind === "widget")
      return matchesCockpitLaunchOrigin(origin, current)
        ? () => selectPiRpcActivityLogForSession(state, origin.sourceSessionId)
        : null;
    return current.hasSourceTask
      ? matchFrictionProposalEntry(facts, selected, current, selectCockpitFriction(state).content)
      : null;
  });
  const ports = {
    readCurrentOrigin,
    readTemplate: vi.fn(async () => template),
    buildPrompt: vi.fn(
      (
        loaded: typeof template,
        _: { generation: number },
        current: NonNullable<ReturnType<typeof readCurrentOrigin>>,
      ) =>
        typeof current === "function"
          ? buildRequiredCockpitWidgetAnalysisPrompt(loaded, {
              ...origin,
              widget,
              activityLog: current(),
              capturedAt: 10,
            })
          : buildCockpitFrictionProposalPrompt(loaded, {
              ...facts,
              entry: current,
              sourceIndex: selected.sourceIndex,
            }),
    ),
    openSession: vi.fn<(prompt: string) => string | null>(() => "destination"),
    onLaunched: vi.fn(cancel),
    reportError: (message: string) => dispatch(workspaceErrorSet(message)),
    messages,
  };
  if (taskless) dispatch(taskRemembered({ sessionId: 1, taskPath: null }));
  const changes = {
    "launch permission": () => {
      canOpen = false;
    },
    workspace: () => dispatch(workspaceLoaded({ ...workspace, root: "/other" })),
    selection: () => dispatch(userLiveSessionChanged(null)),
    registration: () => dispatch(piRpcSessionUnregistered(1)),
    mapping: () => dispatch(piRpcSessionRegistered({ rpcSessionId: "other", cockpitSessionId: 1 })),
    "RPC presence": () => dispatch(sessionRemoved("source")),
    "task path": () => dispatch(taskRemembered({ sessionId: 1, taskPath: "/different" })),
    "raw path": () =>
      dispatch(sessionPathUpdated({ sessionId: "source", sessionPath: "/other.jsonl" })),
    ...(kind === "friction" && {
      "task existence": () => dispatch(workspaceLoaded(makePivanWorkspaceWithTasks([]))),
      "friction path": () => loadFriction(selected.body, `${taskPath}/old.md`),
      "entry at the same ordinal": () => loadFriction("Replaced"),
    }),
  };
  return {
    attempt,
    cancel,
    changes,
    ports,
    store,
    template,
    start: () => launchCockpitSession(pending, attempt, ports),
  };
}

describe.each(["widget", "friction"] as const)("%s confirmation workflow", (kind) => {
  it("rejects every stale origin before and after template IO, without building or opening", async () => {
    for (const phase of ["before", "after"]) {
      for (const name of Object.keys(setup(kind).changes) as (keyof ReturnType<
        typeof setup
      >["changes"])[]) {
        const { changes, ports, start, store, template } = setup(kind);
        const io = deferred<typeof template>();
        ports.readTemplate.mockReturnValueOnce(io.promise);
        if (phase === "before") changes[name]?.();
        const launch = start();
        if (phase === "after") changes[name]?.();
        io.resolve(template);
        const context = `${name} changed ${phase} template IO`;
        await expect(launch, context).rejects.toThrow(ports.messages.stale);
        expect(ports.readTemplate, context).toHaveBeenCalledTimes(phase === "before" ? 0 : 1);
        expect(ports.buildPrompt, context).not.toHaveBeenCalled();
        expect(ports.openSession, context).not.toHaveBeenCalled();
        expect(store.getState().uiPrefs.workspaceError, context).toBe(ports.messages.stale);
      }
    }
  });

  it("ignores duplicate Start and clears a successful confirmation once, using current evidence", async () => {
    const { ports, start, store, template } = setup(kind, { taskless: kind === "widget" });
    const io = deferred<typeof template>();
    ports.readTemplate.mockReturnValueOnce(io.promise);
    expect(ports.readTemplate).not.toHaveBeenCalled();
    const launch = start();
    await start();
    expect(ports.readTemplate).toHaveBeenCalledTimes(1);
    expect(ports.openSession).not.toHaveBeenCalled();
    store.dispatch(
      activityLoaded({
        sessionId: "source",
        entries: [example, { ...example, toolUseId: "appended" }],
      }),
    );
    ports.openSession.mockImplementationOnce(() => {
      store.dispatch(userLiveSessionChanged(null));
      return "destination";
    });
    io.resolve(template);
    await launch;
    await start();
    expect(ports.openSession).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(kind === "widget" ? "appended" : selected.body),
    );
    expect(ports.onLaunched).toHaveBeenCalledTimes(1);
  });

  it("drops late completion and errors after Cancel or an obsolete generation", async () => {
    for (const obsolete of ["cancel", "unmount"]) {
      const { attempt, cancel, ports, start, store, template } = setup(kind);
      const io = deferred<typeof template>();
      ports.readTemplate.mockReturnValueOnce(io.promise);
      const launch = start();
      if (obsolete === "cancel") {
        cancel();
        io.resolve(template);
      } else {
        attempt.generation += 1;
        io.reject(new Error("late template failure"));
      }
      await expect(launch).resolves.toBeUndefined();
      expect(ports.readCurrentOrigin).toHaveBeenCalledTimes(1);
      expect(ports.openSession).not.toHaveBeenCalled();
      expect(ports.onLaunched).not.toHaveBeenCalled();
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
      expect(attempt.submitting).toBe(false);
      if (obsolete === "unmount") await start();
      expect(ports.readTemplate).toHaveBeenCalledTimes(1);
    }
  });

  it("reports template and opener failures without completing the confirmation", async () => {
    const { attempt, ports, start, store } = setup(kind);
    ports.readTemplate.mockRejectedValueOnce(new Error("template IO"));
    await expect(start()).rejects.toThrow(ports.messages.template);
    expect(store.getState().uiPrefs.workspaceError).toBe(ports.messages.template);
    expect(ports.openSession).not.toHaveBeenCalled();
    ports.openSession.mockReturnValueOnce(null).mockImplementationOnce(() => {
      throw new Error("refused");
    });
    for (const failure of ["null", "throw"]) {
      await expect(start(), failure).rejects.toThrow(ports.messages.launch);
      expect(store.getState().uiPrefs.workspaceError).toBe(ports.messages.launch);
      expect(attempt.submitting).toBe(false);
    }
    expect(ports.openSession).toHaveBeenCalledTimes(2);
    expect(ports.onLaunched).not.toHaveBeenCalled();
  });
});

it("does not start an analysis if its own widget has no eligible evidence", async () => {
  const { ports, start, store } = setup("widget", { widget: "largestFileReads" });
  const message = "No eligible evidence remains in this widget.";
  await expect(start()).rejects.toThrow(message);
  expect(store.getState().uiPrefs.workspaceError).toBe(message);
  expect(ports.openSession).not.toHaveBeenCalled();
});
