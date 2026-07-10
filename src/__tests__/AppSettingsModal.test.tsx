import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AppSettingsModal } from "../components/AppSettingsModal";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

const {
  mockRunPiReadinessCheck,
  mockGetAvailableModels,
  mockGetSettings,
  mockPickDirectory,
  mockPickWorkspaceRoot,
  mockPrepareWorkspaceScaffold,
  mockSelectWorkspaceRoot,
  mockCreateWorkspaceScaffold,
  mockClearWorkspaceSelection,
  mockReadWorkspaceDirectory,
  mockGetPivanWorktreeRootInfo,
} = vi.hoisted(() => ({
  mockRunPiReadinessCheck: vi.fn(),
  mockGetAvailableModels: vi.fn(),
  mockGetSettings: vi.fn(),
  mockPickDirectory: vi.fn(),
  mockPickWorkspaceRoot: vi.fn(),
  mockPrepareWorkspaceScaffold: vi.fn(),
  mockSelectWorkspaceRoot: vi.fn(),
  mockCreateWorkspaceScaffold: vi.fn(),
  mockClearWorkspaceSelection: vi.fn(),
  mockReadWorkspaceDirectory: vi.fn(),
  mockGetPivanWorktreeRootInfo: vi.fn(),
}));

vi.mock("../services/piReadiness", () => ({
  runPiReadinessCheck: () => mockRunPiReadinessCheck(),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: () => mockGetAvailableModels(),
  piRpcGetSettingsSnapshot: () => mockGetSettings(),
  piRpcSendRaw: vi.fn(),
}));

vi.mock("../services/workspace", () => ({
  pickDirectory: (title: string) => mockPickDirectory(title),
  pickWorkspaceRoot: () => mockPickWorkspaceRoot(),
  prepareWorkspaceScaffold: (targetPath?: string) => mockPrepareWorkspaceScaffold(targetPath),
  selectWorkspaceRoot: (path: string) => mockSelectWorkspaceRoot(path),
  createWorkspaceScaffold: (path: string, confirmed: boolean) =>
    mockCreateWorkspaceScaffold(path, confirmed),
  clearWorkspaceSelection: () => mockClearWorkspaceSelection(),
  readWorkspaceDirectory: (path: string) => mockReadWorkspaceDirectory(path),
  getPivanWorktreeRootInfo: () => mockGetPivanWorktreeRootInfo(),
  scanCurrentWorkspace: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

function renderModal(preloadedState = {}) {
  const onClose = vi.fn();
  const store = createTestStore(preloadedState);
  const renderResult = renderWithProviders(<AppSettingsModal onClose={onClose} />, { store });
  return { onClose, ...renderResult };
}

beforeEach(() => {
  localStorage.clear();
  mockGetAvailableModels.mockResolvedValue({
    models: [
      { provider: "openai", id: "gpt-5" },
      { provider: "anthropic", id: "claude-sonnet" },
    ],
  });
  mockGetSettings.mockResolvedValue({
    settings: { thinkingLevels: ["off", "minimal", "low", "medium", "high", "xhigh"] },
  });
  mockPickDirectory.mockResolvedValue(null);
  mockPickWorkspaceRoot.mockResolvedValue(null);
  mockPrepareWorkspaceScaffold.mockResolvedValue({
    targetPath: "/new-ws",
    canCreate: true,
    errors: [],
  });
  mockSelectWorkspaceRoot.mockResolvedValue({ root: "/other-ws", epics: [], repos: [] });
  mockCreateWorkspaceScaffold.mockResolvedValue({ root: "/new-ws", epics: [], repos: [] });
  mockClearWorkspaceSelection.mockResolvedValue(undefined);
  mockReadWorkspaceDirectory.mockResolvedValue([]);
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
  it("renders app-level persistent settings", () => {
    renderModal();

    expect(screen.getByRole("dialog", { name: "App Settings" })).toBeTruthy();
    expect(screen.getByText("Pivan")).toBeTruthy();
    expect(screen.getByText(/Pivan preferences and AI session readiness/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Auto-commit/i })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Hide completed tasks/i })).toBeTruthy();
    expect(screen.getByText("Default Pi model")).toBeTruthy();
    expect(screen.getByText("Default Pi thinking level")).toBeTruthy();
    expect(screen.getByText("Experimental Pi Hypa safe tools mode")).toBeTruthy();
    expect(screen.getByText("Task worktree root")).toBeTruthy();
    expect(screen.getByText(/safe replace mode/i)).toBeTruthy();
    // Two rows render a "Use Pi default" clear button (model + thinking).
    expect(screen.getAllByRole("button", { name: "Use Pi default" }).length).toBe(2);
    expect(screen.getByLabelText("Pi readiness status")).toBeTruthy();
  });

  it("shows the app support worktree root without Spotlight privacy guidance", async () => {
    renderModal();

    expect(
      await screen.findByText("/Users/dev/Library/Application Support/com.pivan.app/worktrees"),
    ).toBeTruthy();
    expect(screen.getByText(/default to the app-owned Application Support root/)).toBeTruthy();
    expect(screen.queryByText(/Spotlight privacy:/)).toBeNull();
    expect(screen.queryByText(/Pivan does not silently change Spotlight Privacy/)).toBeNull();
    expect(screen.queryByText(/System Settings → Siri & Spotlight → Spotlight Privacy/)).toBeNull();
    expect(screen.queryByText(/Marker path:/)).toBeNull();
    expect(screen.queryByText(/Legacy root still scanned:/)).toBeNull();
  });

  it("blocks workspace switch and create controls while Pi sessions are registered", () => {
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

    expect(screen.getByText(/Workspace switching and creation are blocked/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Switch workspace" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Create new workspace" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear selection" })).toBeDisabled();
  });

  it("keeps the existing Close action outside the settings scroll body", () => {
    const { container } = renderModal();

    const modal = screen.getByRole("dialog", { name: "App Settings" });
    const scrollBody = container.querySelector(".app-settings-scroll-body");
    const closeButton = screen.getByRole("button", { name: "Close" });
    const actions = closeButton.closest(".modal-actions");

    expect(scrollBody).toBeTruthy();
    expect(
      scrollBody?.contains(screen.getByRole("checkbox", { name: /Hide completed tasks/i })),
    ).toBe(true);
    expect(scrollBody?.contains(screen.getByLabelText("Pi readiness status"))).toBe(true);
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
      expect(store.getState().uiPrefs.defaultPiModel).toEqual({
        provider: "anthropic",
        id: "claude-sonnet",
      }),
    );
    expect(localStorage.getItem("repohub-gui.default-pi-model")).toBe(
      JSON.stringify({ provider: "anthropic", id: "claude-sonnet" }),
    );
    expect(screen.getAllByText("anthropic/claude-sonnet").length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole("button", { name: "Use Pi default" })[0]);
    expect(store.getState().uiPrefs.defaultPiModel).toBeNull();
  });

  it("sets and clears the default Pi thinking level through the chooser", async () => {
    const { store } = renderModal();

    // The thinking row is the second Choose button.
    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    const picker = await screen.findByRole("dialog", {
      name: "Choose Default Pi Thinking Level",
    });
    fireEvent.click(within(picker).getByText("high"));

    await waitFor(() => expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBe("high"));
    expect(localStorage.getItem("repohub-gui.default-pi-thinking-level")).toBe(
      JSON.stringify("high"),
    );

    // Clear via the thinking row's Use Pi default button (second one).
    fireEvent.click(screen.getAllByRole("button", { name: "Use Pi default" })[1]);
    expect(store.getState().uiPrefs.defaultPiThinkingLevel).toBeNull();
  });

  it("falls back to safe thinking levels when Pi settings are unavailable", async () => {
    mockGetSettings.mockRejectedValueOnce(new Error("no pi"));
    renderModal();

    fireEvent.click(screen.getAllByRole("button", { name: "Choose" })[1]);
    const picker = await screen.findByRole("dialog", {
      name: "Choose Default Pi Thinking Level",
    });
    // Safe fallback list is rendered even when settings fail to load.
    expect(within(picker).getByText("medium")).toBeTruthy();
    expect(within(picker).getByText("xhigh")).toBeTruthy();
  });

  it("toggles hide completed tasks through the existing uiPrefs persistence path", () => {
    const { store } = renderModal();
    const hideDone = screen.getByRole("checkbox", { name: /Hide completed tasks/i });

    fireEvent.click(hideDone);

    expect(store.getState().uiPrefs.hideDone).toBe(true);
    expect(localStorage.getItem("repohub-gui.hide-done")).toBe("true");
  });

  it("toggles the experimental Pi Hypa safe tools mode setting", () => {
    const { store } = renderModal();
    const hypaToggle = screen.getByRole("checkbox", {
      name: /Experimental Pi Hypa safe tools mode/i,
    });

    expect(screen.getByText(/safe replace mode/i)).toBeTruthy();
    expect(screen.getByText(/avoid unsafe normal-shell rewrites/i)).toBeTruthy();
    expect(store.getState().uiPrefs.piHypaRuntimeCompressionEnabled).toBe(false);
    fireEvent.click(hypaToggle);

    expect(store.getState().uiPrefs.piHypaRuntimeCompressionEnabled).toBe(true);
    expect(localStorage.getItem("repohub-gui.pi-hypa-runtime-compression-enabled")).toBe("true");
  });

  it("closes from the Close button, backdrop, and Escape while focused in settings", () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("presentation"));
    screen.getByRole("checkbox", { name: /Hide completed tasks/i }).focus();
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
    expect(localStorage.getItem("repohub-gui.kanban-default-qa-smoke-gate")).toBe("true");

    fireEvent.click(reviewPr);
    expect(store.getState().uiPrefs.defaultKanbanReviewPrGate).toBe(true);
    expect(localStorage.getItem("repohub-gui.kanban-default-review-pr-gate")).toBe("true");

    fireEvent.click(deployRelease);
    expect(store.getState().uiPrefs.defaultKanbanDeployReleaseGate).toBe(true);
    expect(localStorage.getItem("repohub-gui.kanban-default-deploy-release-gate")).toBe("true");

    fireEvent.click(qaSmoke);
    expect(store.getState().uiPrefs.defaultKanbanQaSmokeGate).toBe(false);
    expect(store.getState().uiPrefs.defaultKanbanReviewPrGate).toBe(true);
    expect(store.getState().uiPrefs.defaultKanbanDeployReleaseGate).toBe(true);
  });
});
