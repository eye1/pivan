import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useState } from "react";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { ArtifactBackupIndicator } from "../features/preferences/ui/ArtifactBackupIndicator";
import { ArtifactBackupSection } from "../features/preferences/ui/ArtifactBackupSection";
import { useArtifactBackupStatus } from "../features/preferences/hooks/useArtifactBackupStatus";
import { artifactBackupIssue } from "../features/preferences/domain/artifactBackupIssue";
import { isArtifactBackupSnapshot, type ArtifactBackupSnapshot } from "../shared/artifactBackup";
import { applyArtifactBackup } from "../store/thunks/artifactBackupThunks";
import {
  artifactBackupReconnectRequested,
  artifactBackupRequested,
  artifactBackupFailed,
} from "../store/slices/uiPrefsSlice";
import * as service from "../services/artifactBackup";

vi.mock("../services/artifactBackup", () => ({
  onArtifactBackup: vi.fn(),
  getArtifactBackup: vi.fn(),
  listArtifactBackupRemotes: vi.fn(),
  saveArtifactBackup: vi.fn(),
  reloadArtifactBackup: vi.fn(),
  requestArtifactBackup: vi.fn(),
}));
const mocks = vi.mocked(service);
const run = {
  id: 2,
  workspaceRoot: "/A",
  target: "drive:folder",
  startedAt: 1000,
  reason: "manual" as const,
};
const snapshot = (root = "/A", sequence = 1): ArtifactBackupSnapshot => ({
  workspaceRoot: root,
  generation: 1,
  sequence,
  preference: {
    workspaceRoot: root,
    revision: 1,
    configuration: { enabled: false, remote: "drive", folder: "folder" },
    lastSuccessAt: null,
  },
  error: null,
  running: null,
  queued: null,
  earliestStartAt: null,
  outcome: null,
});
const failed = (sequence = 2): ArtifactBackupSnapshot => ({
  ...snapshot("/A", sequence),
  preference: { ...snapshot().preference!, lastSuccessAt: 100 },
  outcome: {
    run,
    completedAt: 2000,
    error: "[remote-operation / copy] Provider cause unknown. Known counts: uploaded=1, verified=0",
    result: null,
  },
});
function setup() {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root: "/A", epics: [], repos: [] }));
  return store;
}
function Host() {
  useArtifactBackupStatus();
  const [settings, setSettings] = useState(false);
  return (
    <>
      <ArtifactBackupIndicator />
      <button onClick={() => setSettings(!settings)}>Settings fixture</button>
      {settings && <ArtifactBackupSection />}
    </>
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
let listeners: Array<(value: ArtifactBackupSnapshot) => void>;
let stops: Array<ReturnType<typeof vi.fn>>;
beforeEach(() => {
  vi.resetAllMocks();
  listeners = [];
  stops = [];
  mocks.onArtifactBackup.mockImplementation(async (callback) => {
    listeners.push(callback);
    const stop = vi.fn();
    stops.push(stop);
    return stop;
  });
  mocks.getArtifactBackup.mockImplementation(async (root) => snapshot(root));
  mocks.listArtifactBackupRemotes.mockResolvedValue(["drive"]);
  mocks.reloadArtifactBackup.mockResolvedValue(snapshot("/A", 20));
  mocks.requestArtifactBackup.mockResolvedValue({ ...failed(10), queued: "manual" });
});

describe("pure backup issue projection", () => {
  const project = (
    value: ArtifactBackupSnapshot | null,
    error: string | null = null,
    root: string | null = "/A",
  ) =>
    artifactBackupIssue(root, {
      root: "/A",
      snapshot: value,
      aliases: [],
      aliasesRequestId: null,
      aliasesError: null,
      requestId: null,
      applying: true,
      error,
      observation: null,
      reconnectRevision: 0,
    });
  it("hides no workspace, missing/loading, Off, unconfigured, running, queued, verified and no-files states alone", () => {
    const values = [
      null,
      snapshot(),
      { ...snapshot(), preference: null },
      { ...snapshot(), running: run },
      { ...snapshot(), queued: "manual" as const },
      {
        ...snapshot(),
        preference: {
          ...snapshot().preference!,
          configuration: { enabled: false, remote: "", folder: "" },
        },
      },
      ...[0, 1].map((verified) => ({
        ...snapshot(),
        outcome: {
          run,
          completedAt: 2000,
          error: null,
          result: { verified, uploaded: 0, identical: verified, replaced: 0, excluded: 0 },
        },
      })),
    ];
    for (const value of values) expect(project(value)).toBeNull();
    expect(project(failed(), null, null)).toBeNull();
    expect(project(failed(), null, "/B")).toBeNull();
    expect(project({ ...failed(), workspaceRoot: "/B" })).toBeNull();
  });
  it("keeps current failure with older verified success and running/queued retry; never fabricates counters or diagnosis", () => {
    const view = project({ ...failed(), running: { ...run, id: 3 }, queued: "manual" });
    expect(view?.label).toBe("Backup failed");
    expect(view?.tooltip).toContain("partial remote effects may remain");
    expect(view?.tooltip).toContain("Provider cause unknown");
    expect(view?.tooltip).toContain("Previous verified success");
    expect(view?.tooltip).toContain("Captured attempt: 2");
    expect(view?.tooltip).toContain("This is not recovery");
    expect(view?.tooltip).not.toMatch(/expired authentication|0 replaced/);
    expect(project({ ...snapshot(), error: "Configuration unavailable" })?.label).toBe(
      "Backup unavailable",
    );
    expect(project(snapshot(), "Read unavailable")?.label).toBe("Backup unavailable");
  });
  it("does not attribute old-target/root outcomes to new configuration, even while an old run remains in flight", () => {
    expect(
      project({
        ...failed(),
        outcome: { ...failed().outcome!, run: { ...run, target: "drive:old" } },
      }),
    ).toBeNull();
    expect(
      project({
        ...failed(),
        outcome: { ...failed().outcome!, run: { ...run, workspaceRoot: "/B" } },
      }),
    ).toBeNull();
    const view = project({
      ...failed(),
      error: "Configuration unavailable",
      outcome: { ...failed().outcome!, run: { ...run, target: "drive:old" } },
      running: { ...run, target: "drive:old" },
    });
    expect(view?.tooltip).toContain("Configured destination: drive:folder");
    expect(view?.tooltip).toContain("drive:old");
    expect(view?.tooltip).not.toContain("Captured attempt");
  });
  it("rejects malformed DTOs instead of rendering invented success", () => {
    expect(isArtifactBackupSnapshot(null)).toBe(false);
    expect(isArtifactBackupSnapshot({ ...snapshot(), preference: undefined })).toBe(false);
    expect(
      isArtifactBackupSnapshot({
        ...failed(),
        outcome: { ...failed().outcome, result: { verified: -1 } },
      }),
    ).toBe(false);
    expect(isArtifactBackupSnapshot(failed())).toBe(true);
  });
});

describe("connected passive lifetime and tooltip", () => {
  it("initializes and updates with Settings closed; copy/focus/Escape have no job/configuration effects, recovery hides an open tooltip", async () => {
    const clipboard = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: clipboard },
      configurable: true,
    });
    mocks.getArtifactBackup.mockResolvedValue(failed());
    const store = setup();
    const view = renderWithProviders(<Host />, { store });
    const indicator = await screen.findByRole("status", { name: "Artifact Drive backup failed" });
    expect(mocks.onArtifactBackup).toHaveBeenCalledOnce();
    expect(mocks.getArtifactBackup).toHaveBeenCalledOnce();
    expect(mocks.onArtifactBackup.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getArtifactBackup.mock.invocationCallOrder[0],
    );
    expect(mocks.listArtifactBackupRemotes).not.toHaveBeenCalled();
    fireEvent.focusIn(indicator);
    expect(screen.getByRole("dialog")).toHaveTextContent("partial remote effects");
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await waitFor(() =>
      expect(clipboard).toHaveBeenCalledWith(expect.stringContaining("Provider cause unknown")),
    );
    fireEvent.keyDown(indicator, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    fireEvent.click(indicator);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    await act(async () =>
      listeners[0]({ ...failed(3), queued: "manual", running: { ...run, id: 3 } }),
    );
    expect(indicator).toBeInTheDocument();
    // An error-free no-files completion supersedes the failure but is not verified success.
    await act(async () =>
      listeners[0]({
        ...snapshot("/A", 4),
        outcome: {
          run: { ...run, id: 3 },
          completedAt: 3000,
          error: null,
          result: { verified: 0, uploaded: 0, identical: 0, replaced: 0, excluded: 0 },
        },
      }),
    );
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mocks.saveArtifactBackup).not.toHaveBeenCalled();
    expect(mocks.reloadArtifactBackup).not.toHaveBeenCalled();
    expect(mocks.requestArtifactBackup).not.toHaveBeenCalled();
    view.unmount();
    expect(stops[0]).toHaveBeenCalledOnce();
  });
  it("subscribes fully before reading, disposes delayed registration and rejects unmounted initial reads", async () => {
    const registration = deferred<() => void>();
    const lateStop = vi.fn();
    mocks.onArtifactBackup.mockImplementationOnce((callback) => {
      listeners.push(callback);
      return registration.promise;
    });
    const store = setup();
    const view = renderWithProviders(<Host />, { store });
    expect(mocks.getArtifactBackup).not.toHaveBeenCalled();
    view.unmount();
    await act(async () => registration.resolve(lateStop));
    expect(lateStop).toHaveBeenCalledOnce();
    expect(mocks.getArtifactBackup).not.toHaveBeenCalled();
    await act(async () => listeners[0](failed(99)));
    expect(store.getState().uiPrefs.artifactBackup.snapshot).toBeNull();
    const read = deferred<ArtifactBackupSnapshot>();
    mocks.getArtifactBackup.mockReturnValueOnce(read.promise);
    const second = renderWithProviders(<Host />, { store });
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledOnce());
    second.unmount();
    await act(async () => read.resolve(failed(100)));
    expect(store.getState().uiPrefs.artifactBackup.snapshot).toBeNull();
  });
  it("rejects retired A→B→A reads/listeners, old native generations/sequences and foreign events", async () => {
    const read = deferred<ArtifactBackupSnapshot>();
    mocks.getArtifactBackup.mockReturnValueOnce(read.promise);
    const store = setup();
    renderWithProviders(<Host />, { store });
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledOnce());
    await act(async () => store.dispatch(workspaceLoaded({ root: "/B", epics: [], repos: [] })));
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(2));
    await act(async () => store.dispatch(workspaceLoaded({ root: "/A", epics: [], repos: [] })));
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(3));
    await act(async () => {
      read.resolve(failed(999));
      listeners[0](failed(999));
      listeners[1](failed(999));
      listeners[2]({ ...failed(999), workspaceRoot: "/B" });
    });
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await act(async () => listeners[2]({ ...failed(10), generation: 3 }));
    expect(screen.getByRole("status")).toHaveTextContent("Backup failed");
    await act(async () => {
      listeners[2]({ ...snapshot("/A", 999), generation: 2 });
      listeners[2]({ ...snapshot("/A", 9), generation: 3 });
    });
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => listeners[2]({ ...snapshot("/A", 11), generation: 4 }));
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(stops[0]).toHaveBeenCalledOnce();
    expect(stops[1]).toHaveBeenCalledOnce();
  });
  it("retains subscription failure across successful snapshots/reads; explicit reconnect proves recovery with no raw exception leak", async () => {
    mocks.onArtifactBackup.mockRejectedValueOnce(
      new Error("SECRET https://user:password@example.test/token"),
    );
    const store = setup();
    renderWithProviders(<Host />, { store });
    const indicator = await screen.findByRole("status");
    fireEvent.click(indicator);
    expect(screen.getByRole("dialog")).toHaveTextContent("subscription unavailable");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("SECRET");
    await act(async () => {
      await store.dispatch(applyArtifactBackup({ type: "read" }));
    });
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => store.dispatch(artifactBackupReconnectRequested()));
    await waitFor(() => expect(screen.queryByRole("status")).not.toBeInTheDocument());
    expect(mocks.onArtifactBackup).toHaveBeenCalledTimes(2);
  });
  it("read failure persists through read start and events; actual read recovery preserves an outcome error and command ownership", async () => {
    mocks.getArtifactBackup.mockRejectedValueOnce(new Error("SECRET transport"));
    const store = setup();
    renderWithProviders(<Host />, { store });
    fireEvent.click(await screen.findByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("status unavailable");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("SECRET");
    await act(async () => listeners[0](snapshot("/A", 3)));
    expect(screen.getByRole("status")).toBeInTheDocument();
    const recovery = deferred<ArtifactBackupSnapshot>();
    mocks.getArtifactBackup.mockReturnValueOnce(recovery.promise);
    await act(async () => store.dispatch(artifactBackupReconnectRequested()));
    expect(screen.getByRole("status")).toBeInTheDocument();
    await act(async () => {
      store.dispatch(artifactBackupRequested({ root: "/A", requestId: "save-in-flight" }));
      recovery.resolve(failed(5));
    });
    expect(store.getState().uiPrefs.artifactBackup.applying).toBe(true);
    expect(store.getState().uiPrefs.artifactBackup.requestId).toBe("save-in-flight");
    expect(store.getState().uiPrefs.artifactBackup.observation?.readError).toBeNull();
    expect(screen.getByRole("status")).toHaveTextContent("Backup failed");
    await act(async () =>
      store.dispatch(
        artifactBackupFailed({ requestId: "save-in-flight", error: "Save unavailable" }),
      ),
    );
    await act(async () => listeners[1](snapshot("/A", 6)));
    expect(screen.getByRole("status")).toHaveTextContent("Backup unavailable");
    expect(store.getState().uiPrefs.artifactBackup.error).toBe("Save unavailable");
    await act(async () => {
      await store.dispatch(applyArtifactBackup({ type: "aliases" }));
    });
    expect(store.getState().uiPrefs.artifactBackup.error).toBe("Save unavailable");
    expect(store.getState().uiPrefs.artifactBackup.requestId).toBe("save-in-flight");
    await act(async () =>
      store.dispatch(artifactBackupRequested({ root: "/A", requestId: "next-save" })),
    );
    expect(store.getState().uiPrefs.artifactBackup.error).toBe("Save unavailable");
    await act(async () => {
      await store.dispatch(applyArtifactBackup({ type: "aliases" }));
    });
    expect(store.getState().uiPrefs.artifactBackup.applying).toBe(true);
    expect(store.getState().uiPrefs.artifactBackup.requestId).toBe("next-save");
  });
  it("Settings reopen keeps one observer; explicit manual run/reload configuration remain separate and read-only reopen cannot retry", async () => {
    mocks.getArtifactBackup.mockResolvedValue(failed());
    const store = setup();
    renderWithProviders(<Host />, { store });
    await screen.findByRole("status");
    for (let index = 0; index < 2; index++) {
      fireEvent.click(screen.getByRole("button", { name: "Settings fixture" }));
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Retry backup now" })).toBeEnabled(),
      );
      fireEvent.click(screen.getByRole("button", { name: "Settings fixture" }));
    }
    expect(mocks.onArtifactBackup).toHaveBeenCalledOnce();
    expect(mocks.requestArtifactBackup).not.toHaveBeenCalled();
    expect(mocks.saveArtifactBackup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Settings fixture" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Retry backup now" })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry backup now" }));
    await waitFor(() => expect(mocks.requestArtifactBackup).toHaveBeenCalledWith("/A", 1));
    await act(async () =>
      listeners[0]({ ...snapshot("/A", 11), error: "Malformed configuration" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Reload backup configuration after repair" }),
    );
    await waitFor(() => expect(mocks.reloadArtifactBackup).toHaveBeenCalledWith("/A"));
    expect(mocks.onArtifactBackup).toHaveBeenCalledOnce();
  });
});
