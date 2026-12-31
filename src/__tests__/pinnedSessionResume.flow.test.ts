import { describe, expect, it, vi } from "vitest";
import { captureSessionLaunchFocus, userNavigated } from "../features/editor/state/tabsSlice";
import { activatePinnedSession } from "../features/session-launch/application/pinnedSessionResume";
import {
  findResumeSessionOpenNow,
  isResumeSessionOpenNow,
} from "../features/session-launch/hooks/resumeSessionOpenNow";
import { workspaceSlice } from "../features/workspace/state/workspaceSlice";
import { piRpcSlice } from "../features/session-interaction/state/piRpcSlice";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import { makeEpicSummary } from "./factories/epic";
import { makeWorkspaceSummary } from "./factories/workspace";
import { createTestStore } from "./factories/store";

const pin = {
  path: "/history/pin.jsonl",
  label: "Renamed assistant",
  kind: "epic",
  epicId: "E0005",
} as const;
const root = "/ws";

function setup() {
  const store = createTestStore();
  const loadWorkspace = (path: string, epicId = "E0005") =>
    store.dispatch(
      workspaceSlice.actions.workspaceLoaded(
        makeWorkspaceSummary({ root: path, epics: [makeEpicSummary({ id: epicId })] }),
      ),
    );
  loadWorkspace(root);
  let resolve!: (value: string | null) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<string | null>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  const lookup = { promise, resolve, reject };
  const mounted = { value: true };
  const ports = {
    workspaceRoot: () => store.getState().workspace.summary?.root,
    isMounted: () => mounted.value,
    findOpen: (path: string) => findResumeSessionOpenNow(store.getState(), [], path),
    resolvePath: vi.fn(() => lookup.promise),
    captureFocus: () => captureSessionLaunchFocus(store.dispatch, store.getState),
    hasEpic: (id: string) =>
      store.getState().workspace.summary?.epics.some((epic) => epic.id === id) ?? false,
    select: vi.fn(),
    start: vi.fn<Parameters<typeof activatePinnedSession>[3]["start"]>(() => "started"),
    pending: vi.fn(),
    missing: vi.fn(),
    error: vi.fn(),
  };
  const attempt = { inFlight: false };
  const register = () => {
    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "open" }));
    store.dispatch(piRpcSlice.actions.sessionConnecting("open"));
    store.dispatch(
      piRpcSlice.actions.sessionPathUpdated({ sessionId: "open", sessionPath: pin.path }),
    );
  };
  return {
    store,
    loadWorkspace,
    lookup,
    mounted,
    ports,
    register,
    activate: () => activatePinnedSession(pin, root, attempt, ports),
  };
}

describe("pinned resume", () => {
  it("selects an already-open exact file without lookup or start", async () => {
    const { activate, register, ports } = setup();
    register();
    await activate();
    expect(ports.select).toHaveBeenCalledExactlyOnceWith("open");
    expect(ports.resolvePath).not.toHaveBeenCalled();
    expect(ports.start).not.toHaveBeenCalled();
  });

  it("prefers the live tab, and still selects an ended tab that is the only one", async () => {
    const { activate, register, ports, store } = setup();
    register();
    store.dispatch(piRpcSlice.actions.sessionDisconnected("open"));
    await activate();
    expect(ports.select).toHaveBeenLastCalledWith("open");
    expect(isResumeSessionOpenNow(store.getState(), [], pin.path)).toBe(false);

    store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 8, rpcSessionId: "resumed" }));
    store.dispatch(piRpcSlice.actions.sessionConnecting("resumed"));
    store.dispatch(
      piRpcSlice.actions.sessionPathUpdated({ sessionId: "resumed", sessionPath: pin.path }),
    );
    await activate();
    expect(ports.select).toHaveBeenLastCalledWith("resumed");
    expect(isResumeSessionOpenNow(store.getState(), [], pin.path)).toBe(true);
    expect(ports.start).not.toHaveBeenCalled();
  });

  it.each([true, false])(
    "rechecks open membership after lookup (focus still current: %s)",
    async (current) => {
      const { activate, register, ports, lookup, store } = setup();
      const pending = activate();
      register();
      if (!current) store.dispatch(userNavigated());
      lookup.resolve(null);
      await pending;
      if (current) expect(ports.select).toHaveBeenCalledExactlyOnceWith("open");
      else expect(ports.select).not.toHaveBeenCalled();
      expect(ports.missing).not.toHaveBeenCalled();
      expect(ports.start).not.toHaveBeenCalled();
    },
  );

  it.each([true, false])(
    "passes exact history and only the latest valid epic (retained: %s)",
    async (retained) => {
      const { activate, loadWorkspace, ports, lookup } = setup();
      const pending = activate();
      await activate();
      if (!retained) loadWorkspace(root, "E0007");
      lookup.resolve(pin.path);
      await pending;
      expect(ports.resolvePath).toHaveBeenCalledExactlyOnceWith(pin.path);
      expect(ports.start).toHaveBeenCalledExactlyOnceWith({
        label: pin.label,
        launchIdentity: { role: "epic", epicId: retained ? pin.epicId : undefined },
        resumeSession: { id: "pin", path: pin.path, label: pin.label, timestamp: "" },
        canLand: expect.any(Function),
      });
      expect(ports.pending.mock.calls).toEqual([[true], [false]]);
    },
  );

  it.each([
    "wrong workspace at click",
    "workspace change",
    "unmount",
    "missing file",
    "different file",
  ] as const)("does not start or select after %s", async (scenario) => {
    const { activate, loadWorkspace, mounted, ports, lookup } = setup();
    if (scenario === "wrong workspace at click") loadWorkspace("/other");
    const pending = activate();
    if (scenario === "workspace change") loadWorkspace("/other");
    if (scenario === "unmount") mounted.value = false;
    lookup.resolve(
      scenario === "missing file"
        ? null
        : scenario === "different file"
          ? "/other.jsonl"
          : pin.path,
    );
    await pending;
    expect(ports.start).not.toHaveBeenCalled();
    expect(ports.select).not.toHaveBeenCalled();
    if (scenario === "wrong workspace at click") expect(ports.resolvePath).not.toHaveBeenCalled();
    if (scenario === "missing file" || scenario === "different file")
      expect(ports.missing).toHaveBeenCalledOnce();
    else expect(ports.pending).not.toHaveBeenCalledWith(false);
  });

  it.each(["lookup fails", "launch refused"])(
    "releases the attempt and reports the error when %s",
    async (scenario) => {
      const { activate, ports, lookup } = setup();
      ports.start.mockReturnValue(null);
      const pending = activate();
      if (scenario === "lookup fails") lookup.reject(new Error("Could not look up history"));
      else lookup.resolve(pin.path);
      await pending;
      expect(ports.error).toHaveBeenLastCalledWith(
        scenario === "lookup fails"
          ? "Could not look up history"
          : "Could not resume this session.",
      );
      expect(ports.pending).toHaveBeenLastCalledWith(false);
      await activate();
      expect(ports.resolvePath).toHaveBeenCalledTimes(2);
    },
  );
});
