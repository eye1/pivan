import { capturedBindings } from "./callbackCapture";
import { Suspense } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { Provider } from "react-redux";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PiSessionShellProvider } from "../surfaces/PiSessionPanel";
import {
  usePiSessionShell,
  type PiSessionShellContextValue,
} from "../features/session-launch/hooks/usePiSessionShell";
import { summaryRefreshed } from "../features/workspace/state/workspaceSlice";
import { piRpcSessionRegistered, piRpcSessionLabelChanged } from "../store/slices/harnessSlice";
import { createTestStore } from "./factories/store";
import type { WorkspaceSummary } from "../types";
import { sessionShellLifetime } from "../lib/sessionShellLifetime";
import { PiSessionHarnessStack } from "../features/session-launch/ui/PiSessionShellPresentation";
import { onDevBridgeCommand, reportDevBridgeResult } from "../services/devBridgeEvents";

vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
  reportDevBridgeResult: vi.fn(async () => undefined),
}));
vi.mock("../features/session-launch/ui/PiSessionShellPresentation", () => ({
  PiSessionHarnessStack: vi.fn(() => null),
  PiSessionHarnessDock: () => null,
  PiSessionsSidebarPane: () => null,
}));

function mountShell() {
  const store = createTestStore();
  let current: PiSessionShellContextValue | undefined;
  function Observe() {
    current = usePiSessionShell();
    return null;
  }
  const workspace = (version: number): WorkspaceSummary => ({
    root: "/callback-fixture",
    epics: [],
    repos: [],
    currentUser: { name: `fixture-user-${version}`, error: null },
  });
  store.dispatch(summaryRefreshed(workspace(0)));
  store.dispatch(
    piRpcSessionRegistered({
      cockpitSessionId: 7,
      rpcSessionId: "fixture-session",
      label: "initial",
    }),
  );
  const view = render(
    <Provider stabilityCheck="always" store={store}>
      <PiSessionShellProvider>
        <Observe />
      </PiSessionShellProvider>
    </Provider>,
  );
  return {
    store,
    unmount: view.unmount,
    read() {
      if (!current) throw new Error("shell-not-mounted");
      return current;
    },
    refresh(version: number) {
      act(() => {
        store.dispatch(summaryRefreshed(workspace(version)));
      });
    },
    renameFact(version: number) {
      act(() => {
        store.dispatch(
          piRpcSessionLabelChanged({ cockpitSessionId: 7, label: `label-${version}` }),
        );
      });
    },
  };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("session-shell callback capture lifetime", () => {
  it("observes committed identities independently without sampling history on rerenders", () => {
    const observation = vi.spyOn(sessionShellLifetime, "observe");
    const sample = vi.spyOn(sessionShellLifetime, "sample");
    try {
      const shell = mountShell();
      expect(observation.mock.calls.map(([role]) => role)).toEqual([
        "workspaceSummary",
        "renamePiSession",
        "openPiSession",
      ]);
      observation.mockClear();
      shell.refresh(1);
      expect(observation.mock.calls.map(([role]) => role)).toEqual([
        "workspaceSummary",
        "openPiSession",
      ]);
      observation.mockClear();
      shell.renameFact(1);
      expect(observation.mock.calls.map(([role]) => role)).toEqual(["renamePiSession"]);
      expect(sample).not.toHaveBeenCalled();
    } finally {
      observation.mockRestore();
      sample.mockRestore();
    }
  });

  it("does not register targets from an uncommitted suspended render", () => {
    const observation = vi.spyOn(sessionShellLifetime, "observe");
    const pending = new Promise(() => undefined);
    function Suspend(): never {
      throw pending;
    }
    try {
      render(
        <Suspense fallback={null}>
          <Provider stabilityCheck="always" store={createTestStore()}>
            <PiSessionShellProvider>
              <Suspend />
            </PiSessionShellProvider>
          </Provider>
        </Suspense>,
      );
      expect(observation).not.toHaveBeenCalled();
    } finally {
      observation.mockRestore();
    }
  });

  it("keeps rename out of the workspace/open render scope after alternating updates", async () => {
    const shell = mountShell();
    for (let i = 1; i <= 4; i += 1) {
      shell.refresh(i);
      shell.renameFact(i);
    }
    const bindings = await capturedBindings(shell.read().renamePiSession);
    expect(bindings).toEqual(expect.arrayContaining(["dispatch", "registeredPiTabs", "setPiTabs"]));
    expect(bindings).not.toContain("workspaceSummary");
    expect(bindings).not.toContain("openPiSession");
  });

  it("keeps open out of the sibling callback scope without dropping its render-captured workspace", async () => {
    const shell = mountShell();
    for (let i = 1; i <= 4; i += 1) {
      shell.renameFact(i);
      shell.refresh(i);
    }
    const bindings = await capturedBindings(shell.read().openPiSession);
    expect(bindings).toContain("workspaceSummary");
    for (const sibling of [
      "renamePiSession",
      "closePiSession",
      "selectPiSession",
      "showSessionCockpit",
    ]) {
      expect(bindings).not.toContain(sibling);
    }
  });

  it.each(["selectPiSession", "closePiSession", "registerHarnessHost"] as const)(
    "keeps %s out of direct and indirect catalog carriers",
    async (role) => {
      const shell = mountShell();
      const retained = shell.read()[role];
      shell.refresh(1);
      expect(shell.read()[role]).toBe(retained);
      shell.renameFact(1);
      shell.refresh(2);
      for (const callback of [retained, shell.read()[role]]) {
        const bindings = await capturedBindings(callback);
        expect(bindings).not.toContain("workspaceSummary");
        expect(bindings).not.toContain("openPiSession");
      }
    },
  );

  it("keeps harness readiness, naming and draft callbacks outside catalog carriers", async () => {
    const shell = mountShell();
    const initial = vi.mocked(PiSessionHarnessStack).mock.calls.slice(-1)[0]?.[0];
    shell.refresh(1);
    shell.renameFact(1);
    const current = vi.mocked(PiSessionHarnessStack).mock.calls.slice(-1)[0]?.[0];
    for (const props of [initial, current]) {
      if (!props) throw new Error("harness-stack-not-mounted");
      for (const callback of [
        props.commandRenamePiSession,
        props.onResponseListenerReady,
        props.setInputDraftForSession,
        props.setQuestionnaireDraftForSession,
        props.clearQuestionnaireDraftForSession,
      ]) {
        const bindings = await capturedBindings(callback);
        expect(bindings).not.toContain("workspaceSummary");
        expect(bindings).not.toContain("openPiSession");
      }
    }
  });

  it("limits bridge capture to its current command ports, not the provider render", async () => {
    const shell = mountShell();
    shell.refresh(1);
    const handler = vi.mocked(onDevBridgeCommand).mock.calls.slice(-1)[0]?.[0];
    if (!handler) throw new Error("bridge-not-subscribed");
    const bindings = await capturedBindings(handler);
    expect(bindings).toContain("portsRef");
    for (const binding of ["workspaceSummary", "taskProgressByPath", "piTabs"]) {
      expect(bindings).not.toContain(binding);
    }
  });

  it("keeps one bridge registration across session and catalog changes", async () => {
    let registered!: (dispose: () => void) => void;
    vi.mocked(onDevBridgeCommand).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          registered = resolve;
        }),
    );
    const shell = mountShell();
    const dispose = vi.fn();
    await act(async () => {
      registered(dispose);
    });
    shell.refresh(1);
    act(() => shell.read().selectPiSession("fixture-session"));
    shell.renameFact(1);
    expect(onDevBridgeCommand).toHaveBeenCalledTimes(1);
    expect(dispose).not.toHaveBeenCalled();
    shell.unmount();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("routes current bridge input exactly once and reports it sent only when a composer takes it", () => {
    const shell = mountShell();
    const handler = vi.mocked(onDevBridgeCommand).mock.calls[0]?.[0];
    if (!handler) throw new Error("bridge-not-subscribed");
    act(() => shell.read().selectPiSession("fixture-session"));
    shell.refresh(1);
    const send = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener("pivan-dev-bridge-send-pi-input", send);
    try {
      handler({ type: "send-pi-input", requestId: "input", text: "fixture input" });
      expect(send).toHaveBeenCalledTimes(1);
      expect((send.mock.calls[0][0] as CustomEvent).detail).toEqual({
        sessionId: "fixture-session",
        text: "fixture input",
      });
      expect(reportDevBridgeResult).toHaveBeenLastCalledWith("input", {
        ok: true,
        sessionId: "fixture-session",
        textLength: 13,
      });
      handler({ type: "send-pi-input", requestId: "empty", text: "  " });
      expect(send).toHaveBeenCalledTimes(1);
      expect(reportDevBridgeResult).toHaveBeenLastCalledWith("empty", {
        ok: false,
        error: "send-pi-input requires an active AI session and text",
      });
    } finally {
      window.removeEventListener("pivan-dev-bridge-send-pi-input", send);
    }
  });

  it("reports bridge input as not sent when no composer takes it", () => {
    const shell = mountShell();
    const handler = vi.mocked(onDevBridgeCommand).mock.calls[0]?.[0];
    if (!handler) throw new Error("bridge-not-subscribed");
    act(() => shell.read().selectPiSession("fixture-session"));
    const ignored = vi.fn();
    window.addEventListener("pivan-dev-bridge-send-pi-input", ignored);
    try {
      handler({ type: "send-pi-input", requestId: "unheard", text: "fixture input" });
      expect(ignored).toHaveBeenCalledTimes(1);
      expect(reportDevBridgeResult).toHaveBeenLastCalledWith("unheard", {
        ok: false,
        error:
          "send-pi-input was not sent: AI session fixture-session has no ready composer; retry once the session is ready",
        sessionId: "fixture-session",
      });
    } finally {
      window.removeEventListener("pivan-dev-bridge-send-pi-input", ignored);
    }
  });

  it("disposes bridge registration arriving after unmount and ignores its late commands", async () => {
    let registered!: (dispose: () => void) => void;
    vi.mocked(onDevBridgeCommand).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          registered = resolve;
        }),
    );
    const shell = mountShell();
    const handler = vi.mocked(onDevBridgeCommand).mock.calls[0][0];
    shell.unmount();
    handler({ type: "open-pi-session", requestId: "after-unmount" });
    expect(reportDevBridgeResult).not.toHaveBeenCalled();
    const dispose = vi.fn();
    await act(async () => {
      registered(dispose);
    });
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("preserves independent callback identities and rename's current registered-tab behavior", () => {
    const shell = mountShell();
    const initial = shell.read();
    shell.refresh(1);
    expect(shell.read().openPiSession).not.toBe(initial.openPiSession);
    expect(shell.read().renamePiSession).toBe(initial.renamePiSession);
    const refreshed = shell.read();
    shell.renameFact(1);
    expect(shell.read().openPiSession).toBe(refreshed.openPiSession);
    expect(shell.read().renamePiSession).not.toBe(refreshed.renamePiSession);
    act(() => {
      shell.read().renamePiSession("fixture-session", "confirmed name");
    });
    expect(shell.store.getState().harness.piRpcSessionLabelByCockpitId[7]).toBe("confirmed name");
    expect(shell.read().tabs.find((t) => t.sessionId === "fixture-session")?.label).toBe(
      "confirmed name",
    );
  });
});
