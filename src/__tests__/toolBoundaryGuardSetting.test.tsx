import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { applyToolBoundaryGuard } from "../store/thunks/toolBoundaryGuardThunks";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";

const { publish } = vi.hoisted(() => ({ publish: vi.fn() }));
vi.mock("../services/toolBoundaryGuard", () => ({ setToolBoundaryGuardEnabled: publish }));
vi.mock("../services/piRpc", () => ({
  piRpcGetConfigControls: vi.fn(async () => ({
    settings: {
      compactionEnabled: true,
      retryEnabled: true,
      hideThinking: false,
      enableSkillCommands: true,
      autoResizeImages: true,
      blockImages: false,
    },
  })),
  piRpcSetConfigControl: vi.fn(),
  piRpcGetAvailableModelsSnapshot: vi.fn(),
}));
vi.mock("../services/workspace", () => ({
  getPivanWorktreeRootInfo: vi.fn(async () => ({ root: "/worktrees" })),
}));

beforeEach(() => {
  localStorage.clear();
  publish.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.restoreAllMocks());

function saved(value?: string) {
  if (value !== undefined) localStorage.setItem("pivan.tool-boundary-guard-enabled", value);
  return uiPrefsSlice.getInitialState();
}

describe("tool-boundary preference", () => {
  it.each([undefined, "null", "0", '"false"', "{}", "[]", "invalid", "true"])(
    "defaults on for %s",
    (value) => {
      expect(saved(value).toolBoundaryGuardEnabled).toBe(true);
    },
  );

  it("hydrates saved off before sessions and round trips both values", async () => {
    const store = createTestStore({ uiPrefs: saved("false") });
    await store.dispatch(applyToolBoundaryGuard());
    expect(publish).toHaveBeenCalledWith(false);
    expect(store.getState().uiPrefs.toolBoundaryGuardEnabled).toBe(false);
    await store.dispatch(applyToolBoundaryGuard(true));
    expect(saved().toolBoundaryGuardEnabled).toBe(true);
    await store.dispatch(applyToolBoundaryGuard(false));
    expect(saved().toolBoundaryGuardEnabled).toBe(false);
  });

  it("does not acknowledge or persist until publication, and rejects overlapping changes", async () => {
    let complete!: () => void;
    publish.mockReturnValue(
      new Promise<void>((resolve) => {
        complete = resolve;
      }),
    );
    const store = createTestStore();
    const pending = store.dispatch(applyToolBoundaryGuard(false));
    await store.dispatch(applyToolBoundaryGuard(true));
    expect(publish).toHaveBeenCalledTimes(1);
    expect(store.getState().uiPrefs.toolBoundaryGuardEnabled).toBe(true);
    expect(localStorage.getItem("pivan.tool-boundary-guard-enabled")).toBeNull();
    complete();
    await pending;
    expect(store.getState().uiPrefs.toolBoundaryGuardEnabled).toBe(false);
    expect(localStorage.getItem("pivan.tool-boundary-guard-enabled")).toBe("false");
  });

  it("keeps acknowledged preference and shows retry on failure", async () => {
    publish.mockRejectedValueOnce(new Error("publication failed"));
    const store = createTestStore();
    renderWithProviders(<AppSettingsModal onClose={() => {}} />, { store });
    fireEvent.click(screen.getByRole("checkbox", { name: "Tool-boundary guard" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("publication failed");
    expect(screen.getByRole("checkbox", { name: "Tool-boundary guard" })).toBeChecked();
    expect(localStorage.getItem("pivan.tool-boundary-guard-enabled")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Retry guard preference" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(publish).toHaveBeenLastCalledWith(true);
  });

  it("provides an accessible immediate toggle and retains it on dialog reopen", async () => {
    const store = createTestStore();
    const first = renderWithProviders(<AppSettingsModal onClose={() => {}} />, { store });
    const toggle = screen.getByRole("checkbox", { name: "Tool-boundary guard" });
    expect(toggle).toBeChecked();
    expect(toggle).toHaveAccessibleDescription(/macOS privacy prompts/);
    fireEvent.click(toggle);
    await waitFor(() => expect(toggle).not.toBeChecked());
    expect(screen.queryByRole("dialog", { name: /confirm/i })).toBeNull();
    first.unmount();
    renderWithProviders(<AppSettingsModal onClose={() => {}} />, { store });
    expect(screen.getByRole("checkbox", { name: "Tool-boundary guard" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("checkbox", { name: "Tool-boundary guard" }));
    await waitFor(() =>
      expect(screen.getByRole("checkbox", { name: "Tool-boundary guard" })).toBeChecked(),
    );
  });

  it("retains session-local operation if persistence is unavailable", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("unavailable");
    });
    const store = createTestStore();
    await store.dispatch(applyToolBoundaryGuard(false));
    expect(store.getState().uiPrefs.toolBoundaryGuardEnabled).toBe(false);
    expect(store.getState().uiPrefs.toolBoundaryGuardError).toBeNull();
  });
});
