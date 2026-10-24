import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { ArtifactBackupSection } from "../features/preferences/ui/ArtifactBackupSection";
import { useArtifactBackupStatus } from "../features/preferences/hooks/useArtifactBackupStatus";
function ObservedSection(props: { onRequestHelp?: () => void }) {
  useArtifactBackupStatus();
  return <ArtifactBackupSection {...props} />;
}
import { applyArtifactBackup } from "../store/thunks/artifactBackupThunks";
import { artifactBackupReceived } from "../store/slices/uiPrefsSlice";
import type { ArtifactBackupSnapshot } from "../shared/artifactBackup";
import * as service from "../services/artifactBackup";
vi.mock("../services/artifactBackup", () => ({
  getArtifactBackup: vi.fn(),
  saveArtifactBackup: vi.fn(),
  requestArtifactBackup: vi.fn(),
  listArtifactBackupRemotes: vi.fn(),
  onArtifactBackup: vi.fn(),
}));
const mocks = vi.mocked(service);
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
function setup(root = "/A") {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root, epics: [], repos: [] }));
  return store;
}
let event: (value: ArtifactBackupSnapshot) => void;
const unlisten = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  mocks.getArtifactBackup.mockImplementation(async (root) => snapshot(root));
  mocks.saveArtifactBackup.mockImplementation(async (root, revision, configuration) => ({
    ...snapshot(root, 2),
    preference: { ...snapshot(root).preference!, configuration, revision: revision + 1 },
  }));
  mocks.requestArtifactBackup.mockResolvedValue({
    ...snapshot(),
    queued: "manual",
    earliestStartAt: 300000,
    sequence: 2,
  });
  mocks.listArtifactBackupRemotes.mockResolvedValue(["drive"]);
  mocks.onArtifactBackup.mockImplementation(async (callback) => {
    event = callback;
    return unlisten;
  });
});

describe("artifact native projection", () => {
  it("rejects late reads, requests and old generation/sequence events across roots", async () => {
    const store = setup();
    let finish!: (value: ArtifactBackupSnapshot) => void;
    mocks.getArtifactBackup.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const old = store.dispatch(applyArtifactBackup({ type: "read" }));
    store.dispatch(workspaceLoaded({ root: "/B", epics: [], repos: [] }));
    await store.dispatch(applyArtifactBackup({ type: "read" }));
    finish(snapshot("/A", 99));
    await old;
    store.dispatch(artifactBackupReceived({ snapshot: snapshot("/A", 999) }));
    store.dispatch(artifactBackupReceived({ snapshot: { ...snapshot("/B", 10), generation: 4 } }));
    store.dispatch(artifactBackupReceived({ snapshot: { ...snapshot("/B", 999), generation: 3 } }));
    expect(store.getState().uiPrefs.artifactBackup.snapshot).toMatchObject({
      workspaceRoot: "/B",
      generation: 4,
      sequence: 10,
    });
  });
  it("retains acknowledged Off after save failure and reports wrong-root/missing transport", async () => {
    const store = setup();
    await store.dispatch(applyArtifactBackup({ type: "read" }));
    mocks.saveArtifactBackup.mockRejectedValueOnce(new Error("disk full"));
    await store.dispatch(
      applyArtifactBackup({
        type: "save",
        configuration: { enabled: true, remote: "drive", folder: "folder" },
      }),
    );
    expect(store.getState().uiPrefs.artifactBackup).toMatchObject({
      applying: false,
      error: expect.stringContaining("Artifact backup request unavailable"),
      snapshot: { preference: { configuration: { enabled: false } } },
    });
    mocks.getArtifactBackup.mockResolvedValueOnce(snapshot("/wrong"));
    await store.dispatch(applyArtifactBackup({ type: "read" }));
    expect(store.getState().uiPrefs.artifactBackup.error).toContain(
      "Artifact backup request unavailable",
    );
  });
  it("subscribes before read; opening/closing reads only, manual actions work Off and queue visibly", async () => {
    const store = setup();
    const view = renderWithProviders(<ObservedSection />, { store });
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole("button", { name: "Back up now" })).toBeEnabled());
    expect(mocks.onArtifactBackup.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.getArtifactBackup.mock.invocationCallOrder[0],
    );
    expect(screen.getByRole("checkbox", { name: "Automatic artifact backup" })).not.toBeChecked();
    expect(screen.getByText(/Last verified successful backup:/)).toHaveTextContent(
      "Never verified",
    );
    expect(screen.getByText(/including manual retries/)).toHaveTextContent(
      "at least five minutes apart",
    );
    fireEvent.click(screen.getByRole("button", { name: "Reload backup status" }));
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(2));
    expect(mocks.saveArtifactBackup).not.toHaveBeenCalled();
    expect(mocks.requestArtifactBackup).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Back up now" }));
    await waitFor(() =>
      expect(screen.getByRole("status")).toHaveTextContent("Manual backup queued"),
    );
    expect(mocks.requestArtifactBackup).toHaveBeenCalledWith("/A", 1);
    view.unmount();
    // Explicit Reload status retired the first listener, then unmount retired the new one.
    expect(unlisten).toHaveBeenCalledTimes(2);
    expect(mocks.saveArtifactBackup).not.toHaveBeenCalled();
  });
  it("renders captured old-root run, failure/previous success and ignores stale completion", async () => {
    const store = setup();
    renderWithProviders(<ObservedSection />, { store });
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(1));
    const run = {
      id: 2,
      workspaceRoot: "/old",
      target: "drive:old-folder",
      startedAt: 5,
      reason: "manual" as const,
    };
    await act(async () =>
      event({
        ...snapshot("/A", 5),
        running: run,
        preference: { ...snapshot().preference!, lastSuccessAt: 1000 },
        outcome: {
          run: { ...run, workspaceRoot: "/A" },
          completedAt: 7,
          result: null,
          error: "verification failed",
        },
      }),
    );
    expect(screen.getByText(/Backup running for/)).toHaveTextContent("/old → drive:old-folder");
    expect(screen.getByRole("button", { name: "Retry backup now" })).toBeEnabled();
    expect(screen.getByRole("alert")).toHaveTextContent("Previous verified success is retained");
    expect(screen.getByText(/Latest backup attempt 2/)).toHaveTextContent("/A → drive:old-folder");
    await act(async () => event(snapshot("/A", 2)));
    expect(screen.getByRole("alert")).toHaveTextContent("verification failed");
    fireEvent.click(screen.getByRole("checkbox", { name: "Automatic artifact backup" }));
    await waitFor(() =>
      expect(mocks.saveArtifactBackup).toHaveBeenCalledWith("/A", 1, {
        enabled: true,
        remote: "drive",
        folder: "folder",
      }),
    );
  });
  it("separates failure counts from previous success and later verified recovery on read-only reopen", async () => {
    const run = {
      id: 7,
      workspaceRoot: "/A",
      target: "drive:folder",
      startedAt: 1000,
      reason: "manual" as const,
    };
    const failed = {
      ...snapshot("/A", 5),
      preference: { ...snapshot().preference!, lastSuccessAt: 100 },
      outcome: {
        run,
        completedAt: 2000,
        result: null,
        error:
          "[remote-operation / copy] Provider cause unknown. Known counts: uploaded=1, verified=0",
      },
    };
    mocks.getArtifactBackup.mockResolvedValue(failed);
    const store = setup();
    const view = renderWithProviders(<ObservedSection />, { store });
    expect(await screen.findByRole("alert")).toHaveTextContent("uploaded=1, verified=0");
    expect(screen.getByText(/Last verified successful backup/)).toHaveTextContent(
      new Date(100).toLocaleString(),
    );
    view.unmount();
    renderWithProviders(<ObservedSection />, { store });
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(2));
    expect(mocks.requestArtifactBackup).not.toHaveBeenCalled();
    expect(mocks.saveArtifactBackup).not.toHaveBeenCalled();
    await act(async () =>
      event({
        ...failed,
        sequence: 6,
        preference: { ...failed.preference, lastSuccessAt: 4000 },
        outcome: {
          run: { ...run, id: 8, startedAt: 3000 },
          completedAt: 4000,
          error: null,
          result: { verified: 1, uploaded: 0, identical: 1, replaced: 0, excluded: 0 },
        },
      }),
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText(/Latest backup attempt 8/)).toBeInTheDocument();
    expect(screen.getByText(/Latest result/)).toHaveTextContent("1 verified, 1 identical");
  });
  it("offers optional help even with missing prerequisites without launching from status or retry", async () => {
    mocks.listArtifactBackupRemotes.mockRejectedValueOnce(new Error("rclone missing"));
    const help = vi.fn();
    renderWithProviders(<ObservedSection onRequestHelp={help} />, { store: setup() });
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Remote aliases may be unavailable in Settings",
      ),
    );
    expect(help).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Help me configure a backup" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Reload backup status" }));
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledTimes(2));
    expect(help).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Help me configure a backup" }));
    expect(help).toHaveBeenCalledOnce();
    expect(mocks.requestArtifactBackup).not.toHaveBeenCalled();
    expect(mocks.saveArtifactBackup).not.toHaveBeenCalled();
  });
  it("disables help without a selected workspace", () => {
    const store = createTestStore();
    renderWithProviders(<ArtifactBackupSection onRequestHelp={vi.fn()} />, { store });
    expect(screen.getByRole("button", { name: "Help me configure a backup" })).toBeDisabled();
  });
  it("surfaces unavailable dependency/aliases and cannot enable through unknown configuration", async () => {
    mocks.listArtifactBackupRemotes.mockRejectedValueOnce(new Error("rclone missing"));
    const store = setup();
    renderWithProviders(<ObservedSection />, { store });
    await waitFor(() => expect(mocks.getArtifactBackup).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Remote aliases may be unavailable in Settings",
      ),
    );
    expect(screen.getByRole("checkbox", { name: "Automatic artifact backup" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Back up now" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Save backup destination" })).toBeDisabled();
  });
});
