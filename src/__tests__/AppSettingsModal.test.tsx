import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import { getWorkspaceAutoSync, setWorkspaceAutoSync } from "../services/git";
import { getClaudeCodeSubscription } from "../services/claudeCodeSubscription";
import { getKanbanAutoContinue, saveKanbanAutoContinue } from "../services/kanbanAutoContinue";
import { getWorkspaceSourceAvailable, setWorkspaceSourceAvailable } from "../services/workspace";

type UiPrefsState = ReturnType<typeof uiPrefsSlice.reducer>;

vi.mock("../services/claudeCodeSubscription", () => ({
  getClaudeCodeSubscription: vi.fn(async () => ({
    enabled: false,
    revision: 0,
    presence: "present",
    reason: null,
  })),
  saveClaudeCodeSubscription: vi.fn(),
  recheckClaudeCodeSubscription: vi.fn(),
}));
vi.mock("../services/kanbanAutoContinue", () => ({
  getKanbanAutoContinue: vi.fn(),
  saveKanbanAutoContinue: vi.fn(),
}));
vi.mock("../services/taskRetention", () => ({
  getCleanupPreferences: vi.fn(async () => ({
    revision: 0,
    policy: {
      worktreeSeconds: 21600,
      disposableScratchSeconds: 21600,
      evidenceScratchSeconds: 604800,
      originBranchSeconds: 604800,
      systemTempSeconds: 86400,
    },
  })),
  saveCleanupPreferences: vi.fn(),
}));
vi.mock("../services/git", () => ({
  getWorkspaceAutoSync: vi.fn(),
  setWorkspaceAutoSync: vi.fn(),
}));

const {
  mockRunPiReadinessCheck,
  mockGetAvailableModels,
  mockGetSettings,
  mockResetWorkspaceAndRestart,
  mockGetPivanWorktreeRootInfo,
} = vi.hoisted(() => ({
  mockRunPiReadinessCheck: vi.fn(),
  mockGetAvailableModels: vi.fn(),
  mockGetSettings: vi.fn(),
  mockResetWorkspaceAndRestart: vi.fn(),
  mockGetPivanWorktreeRootInfo: vi.fn(),
}));

vi.mock("../services/piReadiness", () => ({
  runPiReadinessCheck: () => mockRunPiReadinessCheck(),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableThinkingLevels: vi.fn(async () => ({
    levels: ["off", "low", "medium", "high", "xhigh"],
  })),
  piRpcGetAvailableModelsSnapshot: (options: { source: string; cancel?: boolean }) =>
    mockGetAvailableModels(options),
  piRpcGetSettingsSnapshot: () => mockGetSettings(),
  piRpcGetConfigControls: () => mockGetSettings(),
  piRpcSetConfigControl: vi.fn(),
  piRpcSendRaw: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  resetWorkspaceAndRestart: () => mockResetWorkspaceAndRestart(),
  getPivanWorktreeRootInfo: () => mockGetPivanWorktreeRootInfo(),
  getWorkspaceSourceAvailable: vi.fn(),
  setWorkspaceSourceAvailable: vi.fn(),
  scanCurrentWorkspace: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

function renderModal(preloadedState = {}) {
  const onClose = vi.fn();
  const store = createTestStore({
    ...preloadedState,
    uiPrefs: {
      ...uiPrefsSlice.getInitialState(),
      ...("uiPrefs" in preloadedState ? (preloadedState.uiPrefs as Partial<UiPrefsState>) : {}),
    },
  });
  const renderResult = renderWithProviders(<AppSettingsModal onClose={onClose} />, { store });
  return { onClose, ...renderResult, store };
}

beforeEach(() => {
  modelChoices.invalidate();
  vi.mocked(getKanbanAutoContinue).mockReset().mockResolvedValue({ cap: 0, escalationModel: null });
  vi.mocked(saveKanbanAutoContinue)
    .mockReset()
    .mockImplementation(async (settings) => settings);
  vi.mocked(getWorkspaceSourceAvailable).mockReset().mockResolvedValue(false);
  vi.mocked(setWorkspaceSourceAvailable).mockReset();
  vi.mocked(getClaudeCodeSubscription).mockResolvedValue({
    enabled: false,
    revision: 0,
    presence: "present",
    reason: null,
  });
  vi.stubEnv("DEV", true);
  vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "");
  localStorage.clear();
  mockGetAvailableModels.mockResolvedValue({
    models: [
      { provider: "openai", id: "gpt-5", thinkingLevels: ["off", "low", "medium", "high"] },
      { provider: "anthropic", id: "claude-sonnet", thinkingLevels: ["off", "low", "high"] },
    ],
  });
  mockGetSettings.mockResolvedValue({
    settings: {
      compactionEnabled: true,
      retryEnabled: true,
      hideThinking: false,
      enableSkillCommands: true,
      autoResizeImages: true,
      blockImages: false,
    },
  });
  mockResetWorkspaceAndRestart.mockResolvedValue(undefined);
  mockGetPivanWorktreeRootInfo.mockResolvedValue({
    root: "/Users/dev/Library/Application Support/com.pivan.app/worktrees",
  });
  mockRunPiReadinessCheck.mockResolvedValue({
    status: "ready",
    summary: "Pi is ready for Pivan AI sessions.",
    piPath: "/usr/local/bin/pi",
    version: "0.78.0",
    selectedModel: null,
    modelCount: 1,
    agentDir: "/Users/dev/.pi/agent",
    smokeCommand: "pi --tools read,grep,find,ls --no-session -p 'Reply with READY.'",
    checks: [],
    setupLog: [],
  });
});

afterEach(() => vi.unstubAllEnvs());

describe("AppSettingsModal", () => {
  it("controls the saved memory visibility and explains current-run, always-on collection", async () => {
    localStorage.setItem("pivan.memory-indicator-visible", "false");
    const { store, unmount } = renderModal();
    await act(async () => {});
    const toggle = screen.getByRole("checkbox", { name: "Show memory indicator" });
    expect(toggle).not.toBeChecked();
    expect(toggle).toHaveAccessibleDescription(
      /Collection continues while hidden.*6 hours.*current app run only.*Only this visibility choice is saved/,
    );
    fireEvent.click(toggle);
    expect(toggle).toBeChecked();
    expect(store.getState().uiPrefs.memoryIndicatorVisible).toBe(true);
    expect(localStorage.getItem("pivan.memory-indicator-visible")).toBe("true");
    unmount();
    renderModal();
    await act(async () => {});
    expect(screen.getByRole("checkbox", { name: "Show memory indicator" })).toBeChecked();
  });

  it("reopens AI sessions on launch by default and saves the choice", async () => {
    const { store, unmount } = renderModal();
    await act(async () => {});
    const toggle = screen.getByRole("checkbox", { name: "Reopen AI sessions on launch" });
    expect(toggle).toBeChecked();
    expect(store.getState().uiPrefs.restoreOpenSessions).toBe(true);
    expect(toggle).toHaveAccessibleDescription(/sessions that were open.*running get one/i);
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(store.getState().uiPrefs.restoreOpenSessions).toBe(false);
    expect(localStorage.getItem("pivan.restore-open-sessions")).toBe("false");
    unmount();
    renderModal();
    await act(async () => {});
    expect(
      screen.getByRole("checkbox", { name: "Reopen AI sessions on launch" }),
    ).not.toBeChecked();
  });

  it("loads and saves the Pivan source choice only for the selected workspace", async () => {
    const saved = new Map<string, boolean>();
    vi.mocked(getWorkspaceSourceAvailable).mockImplementation(
      async (root) => saved.get(root) ?? false,
    );
    vi.mocked(setWorkspaceSourceAvailable).mockImplementation(async (root, enabled) => {
      saved.set(root, enabled);
      return enabled;
    });
    const { store, unmount } = renderModal();
    const toggle = () => screen.getByRole("switch", { name: "Pivan source available for changes" });
    expect(toggle()).toBeDisabled();
    expect(getWorkspaceSourceAvailable).not.toHaveBeenCalled();

    await act(async () => store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] })));
    expect(toggle()).toBeEnabled();
    expect(toggle()).not.toBeChecked();
    expect(toggle()).toHaveAccessibleDescription(/new AI sessions in this workspace/);
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).toBeChecked());
    expect(setWorkspaceSourceAvailable).toHaveBeenCalledWith("/ws", true);

    unmount();
    renderWithProviders(<AppSettingsModal onClose={vi.fn()} />, { store });
    await waitFor(() => expect(toggle()).toBeChecked());
    await act(async () =>
      store.dispatch(workspaceLoaded({ root: "/other", epics: [], repos: [] })),
    );
    expect(toggle()).toBeEnabled();
    expect(toggle()).not.toBeChecked();
  });

  it("keeps the previous source choice and shows an error when saving fails", async () => {
    vi.mocked(getWorkspaceSourceAvailable).mockResolvedValue(true);
    vi.mocked(setWorkspaceSourceAvailable).mockRejectedValueOnce("disk is read-only");
    const { store } = renderModal();
    await act(async () => store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] })));
    const toggle = screen.getByRole("switch", { name: "Pivan source available for changes" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    const alert = await screen.findByText(/Could not save the source setting: disk is read-only/);
    expect(alert).toHaveRole("alert");
    expect(toggle).toBeChecked();
    expect(toggle).toBeEnabled();
  });

  it.each([false, true])(
    "keeps Workspace Git and Kanban adjacent to their sections with loaded workspace: %s",
    async (loaded) => {
      const { store } = renderModal();
      if (loaded) {
        vi.mocked(getWorkspaceAutoSync).mockResolvedValue({
          workspaceRoot: "/ws",
          enabled: true,
          revision: 0,
        });
        await act(async () => {
          store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
          await store.dispatch(applyWorkspaceAutoSync());
        });
      }

      const modal = screen.getByRole("dialog", { name: "App Settings" });
      const workspace = within(modal).getAllByRole("heading", { name: "Workspace", level: 3 });
      const workspaceGit = within(modal).getAllByRole("heading", {
        name: "Workspace Git",
        level: 3,
      });
      expect(workspace).toHaveLength(1);
      expect(workspaceGit).toHaveLength(1);
      expect(workspace[0].closest("section")?.nextElementSibling).toBe(
        workspaceGit[0].closest("section"),
      );
      const aiSessions = within(modal).getAllByRole("heading", { name: "AI sessions", level: 3 });
      const kanban = within(modal).getAllByRole("heading", { name: "Kanban", level: 3 });
      const piConfig = within(modal).getAllByRole("heading", {
        name: "Pi configuration",
        level: 3,
      });
      expect(aiSessions).toHaveLength(1);
      expect(kanban).toHaveLength(1);
      expect(piConfig).toHaveLength(1);
      expect(aiSessions[0].closest("section")?.nextElementSibling).toBe(
        kanban[0].closest("section"),
      );
      expect(kanban[0].closest("section")?.nextElementSibling).toBe(piConfig[0].closest("section"));
      expect(
        within(modal)
          .getAllByRole("heading", { level: 3 })
          .map((heading) => heading.textContent),
      ).toEqual([
        "Display",
        "Workspace",
        "Workspace Git",
        "Scheduled cleanup expiration",
        "Claude Code",
        "AI sessions",
        "Kanban",
        "Pi configuration",
      ]);
      expect(
        within(modal).queryByText(/Artifact Drive backup|Help me configure a backup/),
      ).toBeNull();
      const toggle = within(workspaceGit[0].closest("section")!).getByRole("checkbox", {
        name: "Automatic workspace Git sync",
      });
      if (loaded) {
        expect(toggle).toBeEnabled();
        expect(toggle).toBeChecked();
      } else {
        expect(toggle).toBeDisabled();
        expect(toggle).not.toBeChecked();
      }
    },
  );

  it("shows the saved per-workspace choice and acknowledges native save success", async () => {
    vi.mocked(getWorkspaceAutoSync).mockResolvedValue({
      workspaceRoot: "/ws",
      enabled: false,
      revision: 0,
    });
    vi.mocked(setWorkspaceAutoSync).mockResolvedValue({
      workspaceRoot: "/ws",
      enabled: true,
      revision: 1,
    });
    const { store } = renderModal();
    await act(async () => {
      store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
      await store.dispatch(applyWorkspaceAutoSync());
    });
    const toggle = screen.getByRole("checkbox", {
      name: "Automatic workspace Git sync",
    }) as HTMLInputElement;
    expect(toggle.checked).toBe(false);
    expect(toggle).toBeEnabled();
    expect(screen.queryByText(/Saved:/)).toBeNull();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.checked).toBe(true));
    expect(setWorkspaceAutoSync).toHaveBeenCalledWith("/ws", true);
    expect(screen.queryByText(/Saved:/)).toBeNull();
    expect(screen.getByText(/Git status, diffs, manual actions/)).toBeTruthy();
  });

  it("retains the last saved choice and reports a failed save without claiming On", async () => {
    vi.mocked(getWorkspaceAutoSync).mockResolvedValue({
      workspaceRoot: "/ws",
      enabled: false,
      revision: 0,
    });
    vi.mocked(setWorkspaceAutoSync).mockRejectedValueOnce(new Error("disk full"));
    const { store } = renderModal();
    await act(async () => {
      store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
      await store.dispatch(applyWorkspaceAutoSync());
    });
    const toggle = screen.getByRole("checkbox", {
      name: "Automatic workspace Git sync",
    }) as HTMLInputElement;
    fireEvent.click(toggle);
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("disk full"));
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    expect(screen.queryByText(/Saved:/)).toBeNull();
    expect(screen.queryByText(/Automatic sync is inactive/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload sync preference" }));
    await waitFor(() => expect(toggle.disabled).toBe(false));
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByText(/Automatic sync is inactive/)).toBeTruthy();
  });

  it("keeps applying feedback and the saved choice until native acknowledgement", async () => {
    vi.mocked(getWorkspaceAutoSync).mockResolvedValue({
      workspaceRoot: "/ws",
      enabled: true,
      revision: 0,
    });
    let finish!: (value: Awaited<ReturnType<typeof setWorkspaceAutoSync>>) => void;
    vi.mocked(setWorkspaceAutoSync).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    const { store } = renderModal();
    await act(async () => {
      store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
      await store.dispatch(applyWorkspaceAutoSync());
    });
    const toggle = screen.getByRole("checkbox", { name: "Automatic workspace Git sync" });
    expect(toggle).toBeChecked();
    expect(screen.queryByText(/Saved:/)).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByRole("status").textContent).toContain("Applying automatic sync preference");
    expect(toggle).toBeChecked();
    expect(toggle).toBeDisabled();
    expect(screen.queryByText(/Automatic sync is inactive/)).toBeNull();
    await act(async () => {
      finish({ workspaceRoot: "/ws", enabled: false, revision: 1 });
    });
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(toggle).toBeEnabled();
    expect(setWorkspaceAutoSync).toHaveBeenCalledWith("/ws", false);
    expect(screen.queryByText(/Applying automatic sync preference/)).toBeNull();
    expect(screen.queryByText(/Saved:/)).toBeNull();
    expect(screen.getByText(/Automatic sync is inactive/)).toBeTruthy();
  });

  it.each([
    { dev: true, flag: "", warning: true },
    { dev: true, flag: "1", warning: false },
    { dev: false, flag: "", warning: false },
  ])(
    "preserves applicable dev feedback without a success wrapper: %j",
    async ({ dev, flag, warning }) => {
      vi.stubEnv("DEV", dev);
      vi.stubEnv("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", flag);
      vi.mocked(getWorkspaceAutoSync).mockResolvedValue({
        workspaceRoot: "/ws",
        enabled: true,
        revision: 0,
      });
      const { store } = renderModal();
      await act(async () => {
        store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
        await store.dispatch(applyWorkspaceAutoSync());
      });
      const section = screen.getByRole("heading", { name: "Workspace Git" }).closest("section")!;
      expect(section).toHaveClass("app-settings-workspace-git");
      expect(within(section).getByRole("checkbox")).toBeChecked();
      expect(within(section).queryByText(/Saved:/)).toBeNull();
      if (warning) {
        expect(within(section).getByRole("status").textContent).toContain(
          "VITE_PIVAN_DEV_NATIVE_GIT_SYNC=1 is also required",
        );
      } else {
        expect(within(section).queryByRole("status")).toBeNull();
      }
      expect(screen.getByRole("heading", { name: "Display" }).closest("section")).not.toHaveClass(
        "app-settings-workspace-git",
      );
    },
  );

  it("keeps no-workspace, unresolved and mismatched-root preferences safely disabled", async () => {
    const { store } = renderModal();
    const toggle = screen.getByRole("checkbox", { name: "Automatic workspace Git sync" });
    expect(screen.getByText("Select a workspace to configure automatic sync.")).toBeTruthy();
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
    await act(async () => {
      store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
    });
    expect(toggle).toBeDisabled();
    vi.mocked(getWorkspaceAutoSync).mockResolvedValue({
      workspaceRoot: "/ws",
      enabled: true,
      revision: 0,
    });
    await act(async () => {
      await store.dispatch(applyWorkspaceAutoSync());
      store.dispatch(workspaceLoaded({ root: "/other", epics: [], repos: [] }));
    });
    expect(screen.getByText("/other")).toBeTruthy();
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
    expect(screen.queryByText(/Saved:/)).toBeNull();
    expect(screen.queryByText(/Automatic sync is inactive/)).toBeNull();
  });

  it("renders app-level persistent settings", () => {
    renderModal();

    expect(screen.getByRole("dialog", { name: "App Settings" })).toBeTruthy();
    expect(screen.getByText("Pivan")).toBeTruthy();
    expect(screen.getByText(/Restart-persistent Pivan preferences/)).toBeTruthy();
    expect(screen.queryByText(/AI session readiness/)).toBeNull();
    expect(screen.getByText("Default Pi model")).toBeTruthy();
    expect(screen.getByText("Default Pi thinking level")).toBeTruthy();
    expect(screen.queryByText("Experimental safe tools mode")).toBeNull();
    expect(screen.getByText("Task worktree root")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Use Pi default" }).length).toBe(2);
    expect(screen.queryByLabelText("Pi readiness status")).toBeNull();
    expect(mockRunPiReadinessCheck).not.toHaveBeenCalled();
  });

  it("shows the app support worktree root", async () => {
    renderModal();

    expect(
      await screen.findByText("/Users/dev/Library/Application Support/com.pivan.app/worktrees"),
    ).toBeTruthy();
    expect(screen.getByText(/default to the app-owned Application Support root/)).toBeTruthy();
  });

  it("renders reset-only workspace controls and omits former settings actions", () => {
    renderModal({
      workspace: {
        summary: { root: "/ws", epics: [], repos: [] },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
        projectSelectedPath: null,
      },
    });

    expect(screen.getByText(/Pivan remembers \/ws across restarts/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reset workspace" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Switch workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Create new workspace" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear selection" })).toBeNull();
  });

  it("keeps reset available and warns while Pi sessions are registered", () => {
    renderModal({
      workspace: {
        summary: { root: "/ws", epics: [], repos: [] },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
        projectSelectedPath: null,
      },
      harness: {
        sessionStatuses: {},
        liveCockpitSessionId: 7,
        piRpcSessionIds: [7],
        piRpcSessionIdByCockpitId: { 7: "rpc-7" },
        piRpcSessionLabelByCockpitId: {},
        piRpcSessionContextByCockpitId: {},
      },
    });

    expect(screen.getByRole("button", { name: "Reset workspace" })).toBeEnabled();
    expect(
      screen.getByText(/Reset is available while 1 GUI AI session is registered/),
    ).toBeTruthy();
  });

  it("opens confirmation, cancels without mutation, and confirms reset once", async () => {
    renderModal({
      workspace: {
        summary: { root: "/ws", epics: [], repos: [] },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
        projectSelectedPath: null,
      },
      harness: {
        sessionStatuses: {},
        liveCockpitSessionId: 7,
        piRpcSessionIds: [7, 8],
        piRpcSessionIdByCockpitId: { 7: "rpc-7", 8: "rpc-8" },
        piRpcSessionLabelByCockpitId: {},
        piRpcSessionContextByCockpitId: {},
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    const confirmation = screen.getByRole("dialog", { name: "Reset workspace?" });
    expect(
      within(confirmation).getByText(/Files in the workspace directory will not be deleted/),
    ).toBeTruthy();
    expect(within(confirmation).getByText(/All 2 active GUI AI sessions will end/)).toBeTruthy();
    expect(within(confirmation).getByText(/startup setup will be required/)).toBeTruthy();

    fireEvent.click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(mockResetWorkspaceAndRestart).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog", { name: "Reset workspace?" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    const confirmAgain = screen.getByRole("dialog", { name: "Reset workspace?" });
    fireEvent.click(within(confirmAgain).getByRole("button", { name: "Reset and restart" }));
    fireEvent.click(within(confirmAgain).getByRole("button", { name: "Resetting…" }));

    await waitFor(() => expect(mockResetWorkspaceAndRestart).toHaveBeenCalledTimes(1));
  });

  it("surfaces reset preparation errors without closing settings", async () => {
    mockResetWorkspaceAndRestart.mockRejectedValueOnce(new Error("disk denied"));
    renderModal({
      workspace: {
        summary: { root: "/ws", epics: [], repos: [] },
        directoryEntries: {},
        expandedPaths: [],
        loadingDirectories: [],
        projectSelectedPath: null,
      },
    });

    fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset and restart" }));

    expect(
      await screen.findByText(/Failed to reset workspace selection: disk denied/),
    ).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "App Settings" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reset workspace" })).toBeEnabled();
  });

  it("keeps the existing Close action outside the settings scroll body", () => {
    const { container } = renderModal();

    const modal = screen.getByRole("dialog", { name: "App Settings" });
    const scrollBody = container.querySelector(".app-settings-scroll-body");
    const closeButton = screen.getByRole("button", { name: "Close" });
    const actions = closeButton.closest(".modal-actions");

    expect(scrollBody).toBeTruthy();
    expect(
      scrollBody?.contains(
        screen.getByRole("checkbox", { name: "Show approval options at task start" }),
      ),
    ).toBe(true);
    expect(scrollBody?.contains(screen.getAllByRole("button", { name: "Choose" })[0])).toBe(true);
    expect(screen.queryByLabelText("Pi readiness status")).toBeNull();
    expect(mockRunPiReadinessCheck).not.toHaveBeenCalled();
    expect(scrollBody?.contains(closeButton)).toBe(false);
    expect(modal.lastElementChild).toBe(actions);
  });

  it("sets and clears the default Pi model through the filterable picker", async () => {
    const { store } = renderModal();

    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[0]);
    const picker = await screen.findByRole("dialog", { name: "Choose Default Pi Model" });
    fireEvent.change(screen.getByPlaceholderText("Filter models..."), {
      target: { value: "sonnet" },
    });
    expect(screen.queryByText("openai/gpt-5")).toBeNull();
    fireEvent.click(within(picker).getByText("anthropic/claude-sonnet"));

    await waitFor(() =>
      expect(store.getState().uiPrefs.defaultPiModel).toMatchObject({
        provider: "anthropic",
        id: "claude-sonnet",
      }),
    );
    expect(localStorage.getItem("pivan.default-pi-model")).toBe(
      JSON.stringify({ provider: "anthropic", id: "claude-sonnet" }),
    );
    expect(screen.getAllByText("anthropic/claude-sonnet").length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole("button", { name: "Use Pi default" })[0]);
    expect(store.getState().uiPrefs.defaultPiModel).toBeNull();
  });

  it("sets and clears the default Pi thinking level through the chooser", async () => {
    const { store } = renderModal({
      uiPrefs: { defaultPiModel: { provider: "openai", id: "gpt-5" } },
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    const picker = await screen.findByRole("dialog", {
      name: "Choose Default Pi Thinking Level",
    });
    fireEvent.click(within(picker).getByText("high"));

    await waitFor(() => expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBe("high"));
    expect(localStorage.getItem("pivan.default-pi-thinking-level")).toBe(JSON.stringify("high"));

    fireEvent.click(screen.getAllByRole("button", { name: "Use Pi default" })[1]);
    expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
  });

  it("uses prepared exact thinking choices without waiting for an unrelated provider", async () => {
    vi.mocked(getClaudeCodeSubscription).mockResolvedValue({
      enabled: true,
      revision: 1,
      presence: "present",
      reason: null,
    });
    mockGetAvailableModels.mockImplementation(({ source }) =>
      source === "general"
        ? Promise.resolve({
            models: [{ provider: "openai", id: "gpt-5", thinkingLevels: ["off", "high"] }],
          })
        : new Promise(() => {}),
    );
    renderModal({
      uiPrefs: {
        defaultPiModel: { provider: "openai", id: "gpt-5" },
        claudeCode: {
          ...uiPrefsSlice.getInitialState().claudeCode,
          value: { enabled: true, revision: 1, presence: "present", reason: null },
        },
      },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[0]);
    await screen.findByText("openai/gpt-5");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    const picker = await screen.findByRole("dialog", { name: "Choose Default Pi Thinking Level" });
    expect(within(picker).getByText("high")).toBeInTheDocument();
  });

  it("does not resurrect a pending thinking picker after choosing another default model", async () => {
    let settle!: (value: {
      models: { provider: string; id: string; thinkingLevels: string[] }[];
    }) => void;
    mockGetAvailableModels.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const { store } = renderModal({
      uiPrefs: { defaultPiModel: { provider: "openai", id: "gpt-5" } },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    await act(async () =>
      settle({
        models: [
          { provider: "openai", id: "gpt-5", thinkingLevels: ["off", "high"] },
          { provider: "anthropic", id: "claude-sonnet", thinkingLevels: ["off", "low"] },
        ],
      }),
    );
    fireEvent.click(screen.getByText("anthropic/claude-sonnet"));
    expect(store.getState().uiPrefs.defaultPiModel?.provider).toBe("anthropic");
    expect(screen.queryByRole("dialog", { name: "Choose Default Pi Thinking Level" })).toBeNull();
    expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
  });

  it("cancels pending thinking intent on Escape without closing Settings or reporting a late failure", async () => {
    let reject!: (reason: Error) => void;
    mockGetAvailableModels.mockReturnValue(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    const { store, onClose } = renderModal({
      uiPrefs: { defaultPiModel: { provider: "openai", id: "gpt-5" } },
    });
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => reject(new Error("late failure")));
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
    expect(screen.getAllByRole("button", { name: "Choose" })).toHaveLength(2);
    expect(screen.queryByRole("dialog", { name: "Choose Default Pi Thinking Level" })).toBeNull();
  });

  it("prepares Settings before an early picker gesture and ignores disposed thinking replies", async () => {
    let settle!: (value: {
      models: { provider: string; id: string; thinkingLevels: string[] }[];
    }) => void;
    mockGetAvailableModels.mockReturnValue(
      new Promise((resolve) => {
        settle = resolve;
      }),
    );
    const { unmount, store } = renderModal({
      uiPrefs: { defaultPiModel: { provider: "openai", id: "gpt-5" } },
    });
    expect(mockGetAvailableModels).toHaveBeenCalledWith(
      expect.objectContaining({ source: "general" }),
    );
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[0]);
    expect(screen.getByRole("dialog", { name: "Choose Default Pi Model" })).toHaveTextContent(
      "Preparing choices…",
    );
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    unmount();
    await act(async () =>
      settle({ models: [{ provider: "openai", id: "gpt-5", thinkingLevels: ["off", "high"] }] }),
    );
    expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  });

  it.each(["default model", "workspace"])(
    "retires pending thinking intent after a %s change",
    async (change) => {
      let settle!: (value: {
        models: { provider: string; id: string; thinkingLevels: string[] }[];
      }) => void;
      mockGetAvailableModels.mockReturnValue(
        new Promise((resolve) => {
          settle = resolve;
        }),
      );
      const { store } = renderModal({
        uiPrefs: { defaultPiModel: { provider: "openai", id: "gpt-5" } },
      });
      fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
      act(() => {
        if (change === "default model") {
          store.dispatch(
            uiPrefsSlice.actions.defaultPiModelSet({ provider: "anthropic", id: "claude-sonnet" }),
          );
        } else {
          store.dispatch(
            workspaceLoaded({ root: "/synthetic-other-workspace", epics: [], repos: [] }),
          );
        }
      });
      await act(async () =>
        settle({
          models: [
            { provider: "openai", id: "gpt-5", thinkingLevels: ["off", "high"] },
            { provider: "anthropic", id: "claude-sonnet", thinkingLevels: ["off", "low"] },
          ],
        }),
      );
      expect(screen.queryByRole("dialog", { name: "Choose Default Pi Thinking Level" })).toBeNull();
      expect(store.getState().uiPrefs.workspaceError).toBeNull();
      expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
    },
  );

  it("does not fabricate thinking levels when model capabilities are unavailable", async () => {
    mockGetAvailableModels.mockRejectedValueOnce(new Error("no pi"));
    const { store } = renderModal({
      uiPrefs: { defaultPiModel: { provider: "openai", id: "gpt-5" } },
    });

    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    await waitFor(() =>
      expect(store.getState().uiPrefs.workspaceError).toContain(
        "Pi thinking capabilities unavailable",
      ),
    );
    expect(screen.queryByRole("dialog", { name: "Choose Default Pi Thinking Level" })).toBeNull();
  });

  it("closes from the Close button, backdrop, and Escape while focused in settings", () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("presentation"));
    screen.getByRole("checkbox", { name: "Show approval options at task start" }).focus();
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("defaults auto-continue off and saves the limit and chosen escalation model", async () => {
    renderModal();
    const section = within(screen.getByRole("region", { name: "Kanban" }));
    const cap = section.getByRole("combobox", { name: "Automatic continues" });
    await waitFor(() => expect(cap).toHaveValue("0"));
    expect(section.getByText("None")).toBeVisible();
    expect(saveKanbanAutoContinue).not.toHaveBeenCalled();
    fireEvent.change(cap, { target: { value: "1" } });
    await waitFor(() => expect(cap).toHaveValue("1"));
    fireEvent.click(section.getByRole("button", { name: "Choose model" }));
    const picker = await screen.findByRole("dialog", { name: "Choose escalation model" });
    fireEvent.click(await within(picker).findByText("anthropic/claude-sonnet"));
    await waitFor(() => expect(section.getByText("anthropic/claude-sonnet")).toBeVisible());
    expect(saveKanbanAutoContinue).toHaveBeenLastCalledWith({
      cap: 1,
      escalationModel: { provider: "anthropic", id: "claude-sonnet" },
    });
    fireEvent.click(section.getByRole("button", { name: "Clear" }));
    await waitFor(() => expect(section.getByText("None")).toBeVisible());
    expect(saveKanbanAutoContinue).toHaveBeenLastCalledWith({ cap: 1, escalationModel: null });
  });

  it("offers one opt-in Kanban Start visibility checkbox", () => {
    const { store } = renderModal();
    const section = screen.getByRole("region", { name: "Kanban" });
    const checkbox = within(section).getByRole("checkbox");
    expect(checkbox).toHaveAccessibleName("Show approval options at task start");
    expect(checkbox).toHaveAccessibleDescription(/Saved task approvals still apply/);
    expect(checkbox).not.toBeChecked();

    fireEvent.click(checkbox);
    expect(checkbox).toBeChecked();
    expect(store.getState().uiPrefs.showKanbanStartApprovalOptions).toBe(true);

    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();
    expect(store.getState().uiPrefs.showKanbanStartApprovalOptions).toBe(false);
  });
});
