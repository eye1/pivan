import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { workspaceDriftSlice } from "../features/preferences/state/workspaceDriftSlice";
type UiPrefsState = ReturnType<typeof uiPrefsSlice.reducer>;
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import { getWorkspaceAutoSync, setWorkspaceAutoSync } from "../services/git";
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
  piRpcGetAvailableModelsSnapshot: () => mockGetAvailableModels(),
  piRpcGetSettingsSnapshot: () => mockGetSettings(),
  piRpcSendRaw: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  resetWorkspaceAndRestart: () => mockResetWorkspaceAndRestart(),
  getPivanWorktreeRootInfo: () => mockGetPivanWorktreeRootInfo(),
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
  localStorage.clear();
  mockGetAvailableModels.mockResolvedValue({
    models: [
      { provider: "openai", id: "gpt-5", thinkingLevels: ["off", "low", "medium", "high"] },
      { provider: "anthropic", id: "claude-sonnet", thinkingLevels: ["off", "low", "high"] },
    ],
  });
  mockGetSettings.mockResolvedValue({
    settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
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

describe("AppSettingsModal", () => {
  it.each(["passed", "warning", "failed", "error", "checking", "unchecked", "no-workspace"])(
    "omits template UI for %s while adjacent preferences remain usable",
    async (status) => {
      const { store } = renderModal();
      await act(async () => {
        if (status === "no-workspace") return;
        store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
        store.dispatch(
          workspaceDriftSlice.actions.lifetimeStarted({ root: "/ws", lifetime: "test" }),
        );
        if (status === "unchecked") return;
        store.dispatch(
          workspaceDriftSlice.actions.checkStarted({ lifetime: "test", requestId: "test" }),
        );
        if (status === "checking") return;
        if (status === "error") {
          store.dispatch(
            workspaceDriftSlice.actions.checkFailed({ requestId: "test", error: "unavailable" }),
          );
          return;
        }
        store.dispatch(
          workspaceDriftSlice.actions.checkCompleted({
            requestId: "test",
            checkedAt: "2026-09-30T00:00:00Z",
            check: {
              id: "workspace-template",
              title: "Workspace template",
              severity: "warning",
              status: status as "passed" | "warning" | "failed",
              explanation: "Template diagnostic fixture",
              command: null,
              outputSummary: null,
              remediationCommand: null,
              docsUrl: null,
              retryable: true,
            },
          }),
        );
      });
      expect(screen.queryByRole("region", { name: "Current workspace template" })).toBeNull();
      expect(screen.queryByRole("heading", { name: "Workspace template" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Recheck" })).toBeNull();
      const gate = screen.getByRole("checkbox", { name: /Default QA manual smoke/ });
      fireEvent.click(gate);
      expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(true);
      expect(screen.getByRole("checkbox", { name: "Automatic workspace Git sync" })).toBeTruthy();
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
    expect(screen.getByText(/Saved: Off/)).toBeTruthy();
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle.checked).toBe(true));
    expect(setWorkspaceAutoSync).toHaveBeenCalledWith("/ws", true);
    expect(screen.getByText(/Saved: On/)).toBeTruthy();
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
    expect(screen.queryByText(/Saved: On/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reload sync preference" }));
    await waitFor(() => expect(toggle.disabled).toBe(false));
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
    // Two rows render a "Use Pi default" clear button (model + thinking).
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
        sessionActivity: {},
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
        sessionActivity: {},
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
        screen.getByRole("checkbox", { name: /Default QA manual smoke confirmation gate/i }),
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

    // The thinking row is the second Choose button.
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    const picker = await screen.findByRole("dialog", {
      name: "Choose Default Pi Thinking Level",
    });
    fireEvent.click(within(picker).getByText("high"));

    await waitFor(() => expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBe("high"));
    expect(localStorage.getItem("pivan.default-pi-thinking-level")).toBe(JSON.stringify("high"));

    // Clear via the thinking row's Use Pi default button (second one).
    fireEvent.click(screen.getAllByRole("button", { name: "Use Pi default" })[1]);
    expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
  });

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
    screen.getByRole("checkbox", { name: /Default QA manual smoke confirmation gate/i }).focus();
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("toggles Kanban Start HITL gate defaults through checkboxes", () => {
    const { store } = renderModal();

    const qaSmoke = screen.getByRole("checkbox", {
      name: /Default QA manual smoke confirmation gate/i,
    });
    const reviewPr = screen.getByRole("checkbox", {
      name: /Default Review\/PR approval before merge gate/i,
    });
    const deployRelease = screen.getByRole("checkbox", {
      name: /Default deploy\/release approval gate/i,
    });

    expect(qaSmoke).toBeTruthy();
    expect(reviewPr).toBeTruthy();
    expect(deployRelease).toBeTruthy();
    expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(false);
    expect(store.getState().uiPrefs.defaultKanbanReviewPrGate).toBe(false);
    expect(store.getState().uiPrefs.defaultKanbanDeployReleaseGate).toBe(false);

    fireEvent.click(qaSmoke);
    expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(true);
    expect(localStorage.getItem("pivan.kanban-default-qa-smoke-gate")).toBe("true");

    fireEvent.click(reviewPr);
    expect(store.getState().uiPrefs.defaultKanbanReviewPrGate).toBe(true);
    expect(localStorage.getItem("pivan.kanban-default-review-pr-gate")).toBe("true");

    fireEvent.click(deployRelease);
    expect(store.getState().uiPrefs.defaultKanbanDeployReleaseGate).toBe(true);
    expect(localStorage.getItem("pivan.kanban-default-deploy-release-gate")).toBe("true");

    fireEvent.click(qaSmoke);
    expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(false);
    expect(store.getState().uiPrefs.defaultKanbanReviewPrGate).toBe(true);
    expect(store.getState().uiPrefs.defaultKanbanDeployReleaseGate).toBe(true);
  });
});
