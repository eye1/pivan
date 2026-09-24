import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyNetworkFailure } from "../features/monitoring/domain/networkAvailability";
import { syncWorkspaceOnPiStart } from "../services/git";
import {
  networkAvailabilityCleared,
  networkAvailabilitySlice,
  networkRecoveryCheckFinished,
  networkRecoveryCheckStarted,
  networkUnavailableDetected,
} from "../features/monitoring/state/networkAvailabilitySlice";
import { selectNetworkAvailabilityIndicator } from "../features/monitoring/state/networkAvailabilitySelectors";
import { runNetworkAvailabilityRecoveryCheck } from "../features/monitoring/state/networkAvailabilityThunks";
import { createTestStore as createBaseStore } from "./factories/index";
import { resolveAutoSyncFixture } from "./factories/workspaceAutoSync";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
function createTestStore() {
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
  const store = createBaseStore();
  store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  resolveAutoSyncFixture(store.dispatch);
  return store;
}

vi.mock("../services/git", () => ({
  syncWorkspaceOnPiStart: vi.fn(),
}));

const syncWorkspaceOnPiStartMock = vi.mocked(syncWorkspaceOnPiStart);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("network availability", () => {
  it("classifies covered GitHub/git network failures conservatively", () => {
    expect(
      classifyNetworkFailure(
        "ssh: connect to host github.com port 22: Undefined error: 0\nfatal: Could not read from remote repository.",
      ),
    ).toMatchObject({ kind: "ssh", dependency: "git" });
    expect(
      classifyNetworkFailure("fatal: unable to access: Could not resolve host: github.com"),
    ).toMatchObject({ kind: "dns" });
    expect(
      classifyNetworkFailure(
        "Post https://api.github.com/graphql: dial tcp: lookup api.github.com: no such host",
      ),
    ).toMatchObject({ dependency: "github-cli" });
    expect(classifyNetworkFailure("connect: network is unreachable")).toMatchObject({
      kind: "unreachable",
    });
    expect(classifyNetworkFailure("connection refused")).toMatchObject({ kind: "refused" });
  });

  it("does not classify auth, permission, dirty, conflict, or missing-tool errors as network", () => {
    expect(classifyNetworkFailure("Permission denied (publickey).")).toBeNull();
    expect(
      classifyNetworkFailure("You are not logged into any GitHub hosts. Run gh auth login."),
    ).toBeNull();
    expect(classifyNetworkFailure("GitHub CLI (`gh`) is not installed")).toBeNull();
    expect(
      classifyNetworkFailure("native pull stopped because local dirty files could be overwritten"),
    ).toBeNull();
    expect(classifyNetworkFailure("merge conflict in README.md")).toBeNull();
  });

  it("stores outage facts and derives a visible toolbar view model", () => {
    const store = createTestStore();
    store.dispatch(
      networkUnavailableDetected({
        classification: {
          kind: "timeout",
          dependency: "github",
          summary: "connection timed out",
        },
        sourceAction: "scheduled-refresh",
        failedAt: Date.UTC(2026, 5, 29, 9, 10),
      }),
    );

    const view = selectNetworkAvailabilityIndicator(store.getState());
    expect(view.visible).toBe(true);
    if (view.visible) {
      expect(view.label).toBe("Net offline");
      expect(view.tooltip).toContain("scheduled-refresh");
      expect(view.tooltip).toContain("connection timed out");
    }

    store.dispatch(networkRecoveryCheckStarted());
    const checking = selectNetworkAvailabilityIndicator(store.getState());
    expect(checking.visible && checking.label).toBe("Net checking");

    store.dispatch(networkAvailabilityCleared({ checkedAt: Date.now() }));
    expect(selectNetworkAvailabilityIndicator(store.getState()).visible).toBe(false);
  });

  it("does not run recovery sync when there is no active outage", async () => {
    const store = createTestStore();
    syncWorkspaceOnPiStartMock.mockResolvedValue("ok");

    await store.dispatch(runNetworkAvailabilityRecoveryCheck());

    expect(syncWorkspaceOnPiStartMock).not.toHaveBeenCalled();
    expect(store.getState().networkAvailability).toEqual({
      outage: null,
      recovery: {
        inFlight: false,
        lastCheckedAt: null,
        lastError: null,
      },
    });
  });

  it("does not run recovery sync while a recovery check is already in flight", async () => {
    const store = createTestStore();
    store.dispatch(
      networkUnavailableDetected({
        classification: { kind: "dns", dependency: "github", summary: "no such host" },
        sourceAction: "CI monitor",
        failedAt: 1,
      }),
    );
    store.dispatch(networkRecoveryCheckStarted());
    syncWorkspaceOnPiStartMock.mockResolvedValue("ok");

    await store.dispatch(runNetworkAvailabilityRecoveryCheck());

    expect(syncWorkspaceOnPiStartMock).not.toHaveBeenCalled();
    expect(store.getState().networkAvailability.recovery).toMatchObject({
      inFlight: true,
      lastCheckedAt: null,
      lastError: null,
    });
    expect(store.getState().networkAvailability.outage?.sourceAction).toBe("CI monitor");
  });

  it("clears an active outage after a successful recovery sync", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(2_000);
    const store = createTestStore();
    store.dispatch(
      networkUnavailableDetected({
        classification: { kind: "timeout", dependency: "github", summary: "timed out" },
        sourceAction: "CI monitor",
        failedAt: 1,
      }),
    );
    syncWorkspaceOnPiStartMock.mockResolvedValue("synced");

    await store.dispatch(runNetworkAvailabilityRecoveryCheck());

    expect(syncWorkspaceOnPiStartMock).toHaveBeenCalledOnce();
    expect(store.getState().networkAvailability).toEqual({
      outage: null,
      recovery: {
        inFlight: false,
        lastCheckedAt: 2_000,
        lastError: null,
      },
    });
  });

  it("refreshes the outage and records recovery metadata after covered network failures", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(3_000);
    const store = createTestStore();
    store.dispatch(
      networkUnavailableDetected({
        classification: { kind: "timeout", dependency: "github", summary: "timed out" },
        sourceAction: "CI monitor",
        failedAt: 1,
      }),
    );
    syncWorkspaceOnPiStartMock.mockRejectedValue(
      new Error("fatal: unable to access: Could not resolve host: github.com"),
    );

    await store.dispatch(runNetworkAvailabilityRecoveryCheck());

    expect(syncWorkspaceOnPiStartMock).toHaveBeenCalledOnce();
    expect(store.getState().networkAvailability.outage).toMatchObject({
      dependency: "git",
      kind: "dns",
      sourceAction: "network recovery check",
      lastFailedAt: 3_000,
    });
    expect(store.getState().networkAvailability.recovery).toMatchObject({
      inFlight: false,
      lastCheckedAt: 3_000,
      lastError: "fatal: unable to access: Could not resolve host: github.com",
    });
  });

  it("keeps the existing outage classification after non-network recovery failures", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(4_000);
    const store = createTestStore();
    store.dispatch(
      networkUnavailableDetected({
        classification: { kind: "dns", dependency: "github", summary: "no such host" },
        sourceAction: "CI monitor",
        failedAt: 1,
      }),
    );
    syncWorkspaceOnPiStartMock.mockRejectedValue(new Error("Permission denied (publickey)."));

    await store.dispatch(runNetworkAvailabilityRecoveryCheck());

    expect(syncWorkspaceOnPiStartMock).toHaveBeenCalledOnce();
    expect(store.getState().networkAvailability.outage).toMatchObject({
      dependency: "github",
      kind: "dns",
      sourceAction: "CI monitor",
      lastFailureSummary: "no such host",
      lastFailedAt: 1,
    });
    expect(store.getState().networkAvailability.recovery).toMatchObject({
      inFlight: false,
      lastCheckedAt: 4_000,
      lastError: "Permission denied (publickey).",
    });
  });

  it("records recovery check failures without clearing the outage", () => {
    let state = networkAvailabilitySlice.reducer(
      undefined,
      networkUnavailableDetected({
        classification: { kind: "dns", dependency: "github", summary: "no such host" },
        sourceAction: "CI monitor",
        failedAt: 1,
      }),
    );
    state = networkAvailabilitySlice.reducer(state, networkRecoveryCheckStarted());
    state = networkAvailabilitySlice.reducer(
      state,
      networkRecoveryCheckFinished({ checkedAt: 2, error: "still offline" }),
    );

    expect(state.outage?.sourceAction).toBe("CI monitor");
    expect(state.recovery).toMatchObject({
      inFlight: false,
      lastCheckedAt: 2,
      lastError: "still offline",
    });
  });
});
