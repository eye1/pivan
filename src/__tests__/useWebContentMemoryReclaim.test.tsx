import type { ReactNode } from "react";
import { Provider } from "react-redux";
import { act, renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWebContentMemoryReclaim } from "../features/preferences/hooks/useWebContentMemoryReclaim";
import {
  cleanupStalePiRpcChildren,
  getMemorySnapshot,
  restartAppForMemoryReclaim,
} from "../services/workspace";
import { piRpcSessionRegistered } from "../store/slices/harnessSlice";
import {
  sessionConnecting,
  sessionConnected,
} from "../features/session-interaction/state/piRpcSlice";
import { tabOpened } from "../features/editor/state/tabsSlice";
import { createTestStore } from "./factories/store";
import { memorySnapshot } from "./factories/memorySnapshot";
import { makeProjectFileTab } from "./factories/tab";

vi.mock("../services/workspace", () => ({
  getMemorySnapshot: vi.fn(),
  cleanupStalePiRpcChildren: vi.fn(),
  restartAppForMemoryReclaim: vi.fn(),
}));

const snapshot = memorySnapshot();
const staleSnapshot = memorySnapshot({
  directPiChildren: { count: 1 },
  processes: {
    ...snapshot.processes,
    directPiChildren: [
      {
        pid: 777,
        ppid: 1234,
        footprintKb: null,
        processIdentity: "777:birth",
        elapsedSeconds: 300,
        stat: "S",
        commandBasename: "node",
      },
    ],
  },
});
const cleanupResult = {
  inspectedPids: [777],
  candidatePids: [777],
  signaledPids: [777],
  remainingPids: [],
  beforeCount: 1,
  signaledCount: 1,
  remainingCount: 0,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

function setup(ready = true) {
  const store = createTestStore();
  const hook = renderHook(({ ready }) => useWebContentMemoryReclaim(ready), {
    initialProps: { ready },
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  });
  const request = () => act(() => hook.result.current.requestConfirmation());
  const confirm = () => act(async () => hook.result.current.confirm());
  return { ...hook, store, request, confirm };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getMemorySnapshot).mockResolvedValue(snapshot);
  vi.mocked(cleanupStalePiRpcChildren).mockResolvedValue(cleanupResult);
  vi.mocked(restartAppForMemoryReclaim).mockResolvedValue(undefined);
});

describe("useWebContentMemoryReclaim", () => {
  it("requires confirmation and performs no effects for request/cancel alone", async () => {
    const hook = setup();
    await hook.confirm();
    hook.request();
    expect(hook.result.current.status).toBe("confirming");
    act(() => hook.result.current.cancel());
    expect(hook.result.current.status).toBe("idle");
    await hook.confirm();
    expect(getMemorySnapshot).not.toHaveBeenCalled();
    expect(cleanupStalePiRpcChildren).not.toHaveBeenCalled();
    expect(restartAppForMemoryReclaim).not.toHaveBeenCalled();
  });

  it("fails without effects when readiness is lost during confirmation", async () => {
    const hook = setup();
    hook.request();
    hook.rerender({ ready: false });
    await hook.confirm();
    expect(hook.result.current.status).toBe("failed");
    expect(hook.result.current.error).toBeNull();
    expect(getMemorySnapshot).not.toHaveBeenCalled();
  });

  it("samples then restarts exactly once for duplicate confirms from the same render", async () => {
    const pending = deferred<typeof snapshot>();
    vi.mocked(getMemorySnapshot).mockReturnValue(pending.promise);
    const hook = setup();
    hook.request();
    const confirm = hook.result.current.confirm;
    let first!: Promise<void>;
    act(() => {
      first = confirm();
      void confirm();
    });
    expect(hook.result.current.status).toBe("checking");
    expect(getMemorySnapshot).toHaveBeenCalledOnce();
    expect(restartAppForMemoryReclaim).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve(snapshot);
      await first;
    });
    expect(hook.result.current.status).toBe("restarting");
    expect(hook.result.current.pressure?.safeToRestart).toBe(true);
    expect(cleanupStalePiRpcChildren).not.toHaveBeenCalled();
    expect(restartAppForMemoryReclaim).toHaveBeenCalledOnce();
  });

  it.each(["displayed session", "active session", "dirty tab"])(
    "reads a new %s from Redux after the initial snapshot await",
    async (blocker) => {
      const pending = deferred<typeof snapshot>();
      vi.mocked(getMemorySnapshot).mockReturnValue(pending.promise);
      const hook = setup();
      hook.request();
      act(() => void hook.result.current.confirm());
      act(() => {
        if (blocker === "displayed session")
          hook.store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s7" }));
        else if (blocker === "active session") {
          hook.store.dispatch(sessionConnecting("s7"));
          hook.store.dispatch(sessionConnected("s7"));
        } else hook.store.dispatch(tabOpened(makeProjectFileTab({ isDirty: true })));
      });
      await act(async () => pending.resolve(staleSnapshot));
      expect(hook.result.current.status).toBe("blocked");
      expect(hook.result.current.pressure?.blockers).toHaveLength(2);
      expect(cleanupStalePiRpcChildren).not.toHaveBeenCalled();
      expect(restartAppForMemoryReclaim).not.toHaveBeenCalled();
    },
  );

  it.each(["safe", "remaining child", "new session", "new dirty tab"])(
    "cleans only candidate PIDs and reclassifies a fresh snapshot: %s",
    async (outcome) => {
      const fresh = deferred<typeof snapshot>();
      vi.mocked(getMemorySnapshot)
        .mockResolvedValueOnce(staleSnapshot)
        .mockReturnValueOnce(fresh.promise);
      const hook = setup();
      hook.request();
      act(() => void hook.result.current.confirm());
      await waitFor(() => expect(getMemorySnapshot).toHaveBeenCalledTimes(2));
      expect(cleanupStalePiRpcChildren).toHaveBeenCalledExactlyOnceWith([777]);
      expect(restartAppForMemoryReclaim).not.toHaveBeenCalled();
      expect(vi.mocked(getMemorySnapshot).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(cleanupStalePiRpcChildren).mock.invocationCallOrder[0],
      );
      expect(vi.mocked(cleanupStalePiRpcChildren).mock.invocationCallOrder[0]).toBeLessThan(
        vi.mocked(getMemorySnapshot).mock.invocationCallOrder[1],
      );
      act(() => {
        if (outcome === "new session")
          hook.store.dispatch(piRpcSessionRegistered({ cockpitSessionId: 7, rpcSessionId: "s7" }));
        if (outcome === "new dirty tab")
          hook.store.dispatch(tabOpened(makeProjectFileTab({ isDirty: true })));
      });
      await act(async () =>
        fresh.resolve(outcome === "remaining child" ? staleSnapshot : snapshot),
      );
      expect(hook.result.current.stalePiCleanupSummary).toBe(
        "Stale Pi child cleanup signaled 1; 0 still present after resnapshot.",
      );
      expect(hook.result.current.status).toBe(outcome === "safe" ? "restarting" : "blocked");
      expect(restartAppForMemoryReclaim).toHaveBeenCalledTimes(outcome === "safe" ? 1 : 0);
      expect(cleanupStalePiRpcChildren).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ["snapshot", "cancel"],
    ["cleanup", "cancel"],
    ["resnapshot", "cancel"],
    ["snapshot", "unmount"],
    ["cleanup", "unmount"],
    ["resnapshot", "unmount"],
  ])("invalidates pending %s on %s", async (stage, dismissal) => {
    const pendingSnapshot = deferred<typeof snapshot>();
    const pendingCleanup = deferred<typeof cleanupResult>();
    if (stage === "snapshot")
      vi.mocked(getMemorySnapshot).mockReturnValueOnce(pendingSnapshot.promise);
    else {
      vi.mocked(getMemorySnapshot).mockResolvedValueOnce(staleSnapshot);
      if (stage === "cleanup")
        vi.mocked(cleanupStalePiRpcChildren).mockReturnValueOnce(pendingCleanup.promise);
      else vi.mocked(getMemorySnapshot).mockReturnValueOnce(pendingSnapshot.promise);
    }
    const hook = setup();
    hook.request();
    act(() => void hook.result.current.confirm());
    if (stage === "cleanup")
      await waitFor(() => expect(cleanupStalePiRpcChildren).toHaveBeenCalledOnce());
    if (stage === "resnapshot")
      await waitFor(() => expect(getMemorySnapshot).toHaveBeenCalledTimes(2));
    if (dismissal === "unmount") hook.unmount();
    else act(() => hook.result.current.cancel());
    await act(async () => {
      pendingSnapshot.resolve(stage === "snapshot" ? staleSnapshot : snapshot);
      pendingCleanup.resolve(cleanupResult);
    });
    expect(getMemorySnapshot).toHaveBeenCalledTimes(stage === "resnapshot" ? 2 : 1);
    expect(cleanupStalePiRpcChildren).toHaveBeenCalledTimes(stage === "snapshot" ? 0 : 1);
    expect(restartAppForMemoryReclaim).not.toHaveBeenCalled();
    if (dismissal === "cancel") {
      expect(hook.result.current.status).toBe("idle");
      expect(hook.result.current.pressure).toBeNull();
      expect(hook.result.current.stalePiCleanupSummary).toBeNull();
    }
  });

  it.each(["resolve", "reject"])(
    "ignores stale %s without unlocking or overwriting a newer attempt",
    async (outcome) => {
      const old = deferred<typeof snapshot>();
      const current = deferred<typeof snapshot>();
      vi.mocked(getMemorySnapshot)
        .mockReturnValueOnce(old.promise)
        .mockReturnValueOnce(current.promise);
      const hook = setup();
      hook.request();
      act(() => void hook.result.current.confirm());
      act(() => hook.result.current.cancel());
      hook.request();
      const confirm = hook.result.current.confirm;
      act(() => void confirm());
      await act(async () => {
        if (outcome === "resolve") old.resolve(staleSnapshot);
        else old.reject(new Error("stale failure"));
      });
      expect(hook.result.current.status).toBe("checking");
      expect(hook.result.current.error).toBeNull();
      await act(async () => confirm());
      expect(getMemorySnapshot).toHaveBeenCalledTimes(2);
      expect(cleanupStalePiRpcChildren).not.toHaveBeenCalled();
      await act(async () => current.resolve(snapshot));
      expect(restartAppForMemoryReclaim).toHaveBeenCalledOnce();
      expect(hook.result.current.status).toBe("restarting");
    },
  );

  it.each(["snapshot", "cleanup", "resnapshot", "restart"])(
    "reports %s failure and allows a later attempt",
    async (stage) => {
      if (stage === "snapshot")
        vi.mocked(getMemorySnapshot).mockRejectedValueOnce("snapshot unavailable");
      if (stage === "cleanup" || stage === "resnapshot") {
        vi.mocked(getMemorySnapshot).mockResolvedValueOnce(staleSnapshot);
        if (stage === "cleanup")
          vi.mocked(cleanupStalePiRpcChildren).mockRejectedValueOnce(
            new Error("cleanup unavailable"),
          );
        else
          vi.mocked(getMemorySnapshot).mockRejectedValueOnce(new Error("resnapshot unavailable"));
      }
      if (stage === "restart")
        vi.mocked(restartAppForMemoryReclaim).mockRejectedValueOnce(
          new Error("restart unavailable"),
        );
      const hook = setup();
      hook.request();
      await hook.confirm();
      expect(hook.result.current.status).toBe("failed");
      expect(hook.result.current.error).toBe(`${stage} unavailable`);
      expect(restartAppForMemoryReclaim).toHaveBeenCalledTimes(stage === "restart" ? 1 : 0);
      act(() => hook.result.current.cancel());
      expect(hook.result.current.error).toBe(`${stage} unavailable`);
      hook.request();
      expect(hook.result.current.error).toBe(`${stage} unavailable`);
      await hook.confirm();
      expect(hook.result.current.error).toBeNull();
      expect(hook.result.current.status).toBe("restarting");
    },
  );

  it("retains pressure/cleanup on cancel and request, resetting cleanup only on confirm", async () => {
    vi.mocked(getMemorySnapshot).mockResolvedValue(staleSnapshot);
    vi.mocked(cleanupStalePiRpcChildren).mockResolvedValue({
      ...cleanupResult,
      remainingCount: 1,
      remainingPids: [777],
    });
    const hook = setup();
    hook.request();
    await hook.confirm();
    const pressure = hook.result.current.pressure;
    const summary = hook.result.current.stalePiCleanupSummary;
    expect(summary).toContain("1 still present");
    act(() => hook.result.current.cancel());
    hook.request();
    expect(hook.result.current.pressure).toBe(pressure);
    expect(hook.result.current.stalePiCleanupSummary).toBe(summary);
    vi.mocked(getMemorySnapshot).mockRejectedValueOnce(new Error("unavailable"));
    await hook.confirm();
    expect(hook.result.current.pressure).toBe(pressure);
    expect(hook.result.current.stalePiCleanupSummary).toBeNull();
  });
});
