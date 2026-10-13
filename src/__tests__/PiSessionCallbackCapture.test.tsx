import { Session } from "node:inspector/promises";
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

vi.mock("../services/devBridgeEvents", () => ({
  onDevBridgeCommand: vi.fn(async () => () => undefined),
}));
vi.mock("../features/session-launch/ui/PiSessionShellPresentation", () => ({
  PiSessionHarnessStack: () => null,
  PiSessionHarnessDock: () => null,
  PiSessionsSidebarPane: () => null,
}));

// Inspect only this test worker's callback closure. No heap dump, forced GC,
// target app, provider, native RPC, or timing-dependent WeakRef assertion.
async function capturedBindings(callback: object): Promise<string[]> {
  const inspector = new Session();
  const global = globalThis as typeof globalThis & { __pivanCaptureTest?: object };
  global.__pivanCaptureTest = callback;
  inspector.connect();
  try {
    const { result } = await inspector.post("Runtime.evaluate", {
      expression: "globalThis.__pivanCaptureTest",
      objectGroup: "pivan-callback-capture-test",
    });
    expect(result.objectId).toBeDefined();
    const properties = await inspector.post("Runtime.getProperties", {
      objectId: result.objectId!,
    });
    const scopesId = properties.internalProperties?.find((p) => p.name === "[[Scopes]]")?.value
      ?.objectId;
    expect(scopesId).toBeDefined();
    const scopes = await inspector.post("Runtime.getProperties", { objectId: scopesId! });
    // Vite reports Block scopes; destructured parameters and the body can have
    // separate environments. Check all non-global scopes, not just the first.
    const closures = scopes.result.filter(
      (p) => /^\d+$/.test(p.name) && p.value?.description !== "Global",
    );
    expect(closures.length).toBeGreaterThan(0);
    expect(closures.length).toBeLessThan(10);
    const names: string[] = [];
    for (const closure of closures) {
      expect(closure.value?.objectId).toBeDefined();
      const bindings = await inspector.post("Runtime.getProperties", {
        objectId: closure.value!.objectId!,
      });
      names.push(...bindings.result.map((p) => p.name));
    }
    return names;
  } finally {
    delete global.__pivanCaptureTest;
    await inspector.post("Runtime.releaseObjectGroup", {
      objectGroup: "pivan-callback-capture-test",
    });
    inspector.disconnect();
  }
}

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
  render(
    <Provider store={store}>
      <PiSessionShellProvider>
        <Observe />
      </PiSessionShellProvider>
    </Provider>,
  );
  return {
    store,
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

afterEach(cleanup);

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
          <Provider store={createTestStore()}>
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
