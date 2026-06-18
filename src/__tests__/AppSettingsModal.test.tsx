import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { AppSettingsModal } from "../components/AppSettingsModal";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";

const { mockRunPiReadinessCheck, mockGetAvailableModels } = vi.hoisted(() => ({
  mockRunPiReadinessCheck: vi.fn(),
  mockGetAvailableModels: vi.fn(),
}));

vi.mock("../services/piReadiness", () => ({
  runPiReadinessCheck: () => mockRunPiReadinessCheck(),
}));

vi.mock("../services/piRpc", () => ({
  piRpcGetAvailableModelsSnapshot: () => mockGetAvailableModels(),
  piRpcSendRaw: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

function renderModal() {
  const onClose = vi.fn();
  const store = createTestStore();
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
  mockRunPiReadinessCheck.mockResolvedValue({
    status: "ready",
    summary: "Pi is ready for RepoHub AI sessions.",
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
    expect(screen.getByText("RepoHub GUI")).toBeTruthy();
    expect(screen.getByText(/RepoHub preferences and AI session readiness/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: /Auto-commit/i })).toBeNull();
    expect(screen.getByRole("checkbox", { name: /Hide completed tasks/i })).toBeTruthy();
    expect(screen.getByText("Default Pi model")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use Pi default" })).toBeTruthy();
    expect(screen.getByLabelText("Pi readiness status")).toBeTruthy();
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

    fireEvent.click(screen.getByRole("button", { name: "Choose" }));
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

    fireEvent.click(screen.getByRole("button", { name: "Use Pi default" }));
    expect(store.getState().uiPrefs.defaultPiModel).toBeNull();
  });

  it("toggles hide completed tasks through the existing uiPrefs persistence path", () => {
    const { store } = renderModal();
    const hideDone = screen.getByRole("checkbox", { name: /Hide completed tasks/i });

    fireEvent.click(hideDone);

    expect(store.getState().uiPrefs.hideDone).toBe(true);
    expect(localStorage.getItem("repohub-gui.hide-done")).toBe("true");
  });

  it("closes from the Close button, backdrop, and Escape while focused in settings", () => {
    const { onClose } = renderModal();

    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("presentation"));
    screen.getByRole("checkbox", { name: /Hide completed tasks/i }).focus();
    fireEvent.keyDown(window, { key: "Escape" });

    expect(onClose).toHaveBeenCalledTimes(3);
  });
});
