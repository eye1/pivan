import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AppSettingsModal } from "../features/preferences/ui/AppSettingsModal";
import { KanbanAutoContinueSettings } from "../features/preferences/ui/KanbanAutoContinueSettings";
import { WorkspaceSourceAvailableSetting } from "../features/preferences/ui/WorkspaceSourceAvailableSetting";
import { modelChoices } from "../features/session-interaction/adapters/modelChoices";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { harnessSlice } from "../store/slices/harnessSlice";
import { uiPrefsSlice } from "../store/slices/uiPrefsSlice";
import { fakeSettingsNative, settingsModels } from "./factories/settingsNative";
import { createTestStore } from "./factories/store";
import { renderWithProviders } from "./test-utils";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

beforeEach(() => {
  invoke.mockReset().mockImplementation(fakeSettingsNative());
  localStorage.clear();
});

afterEach(() => {
  cleanup();
  modelChoices.invalidate();
  vi.unstubAllEnvs();
  localStorage.clear();
});

async function renderSettings(store = createTestStore()) {
  const onClose = vi.fn();
  const view = renderWithProviders(<AppSettingsModal onClose={onClose} />, { store });
  await act(async () => {});
  return { ...view, onClose };
}

const settingsDialog = () => screen.getByRole("dialog", { name: "App Settings" });
const aiSessions = () => within(screen.getByRole("region", { name: "AI sessions" }));
const startOptions = { name: "Show approval options at task start" };

it("keeps compact settings in order and the dismissal footer outside the scroll body", async () => {
  const { onClose } = await renderSettings();
  const dialog = settingsDialog();
  expect(
    within(dialog)
      .getAllByRole("heading", { level: 3 })
      .map((node) => node.textContent),
  ).toEqual([
    "Workspace",
    "Scheduled cleanup expiration",
    "Claude Code",
    "AI sessions",
    "Kanban",
    "Diagnostics",
    "Pi configuration",
  ]);
  expect(within(dialog).getByText("/fixture/Application Support/worktrees")).toBeVisible();
  expect(
    aiSessions().getAllByRole("button", { name: /^Reset (Planner|Implementation)/ }),
  ).toHaveLength(4);
  expect(invoke).not.toHaveBeenCalledWith("run_pi_readiness_check");

  const close = within(dialog).getByRole("button", { name: "Close" });
  const focused = within(dialog).getByRole("checkbox", startOptions);
  expect(focused.closest(".app-settings-scroll-body")).not.toBeNull();
  expect(close.closest(".app-settings-scroll-body")).toBeNull();
  fireEvent.click(close);
  fireEvent.click(dialog.parentElement!);
  focused.focus();
  fireEvent.keyDown(focused, { key: "Escape" });
  expect(onClose).toHaveBeenCalledTimes(3);
});

it("labels and wires the session restore and Start options checkboxes", async () => {
  const store = createTestStore();
  await renderSettings(store);
  const restore = aiSessions().getByRole("checkbox", { name: "Reopen AI sessions on launch" });
  const approvals = within(screen.getByRole("region", { name: "Kanban" })).getByRole(
    "checkbox",
    startOptions,
  );
  expect(restore).toBeChecked();
  expect(restore).toHaveAccessibleDescription(/sessions that were open.*running get one/i);
  expect(approvals).not.toBeChecked();
  expect(approvals).toHaveAccessibleDescription(/Saved task approvals still apply/);
  for (const control of [restore, approvals]) fireEvent.click(control);
  expect(store.getState().uiPrefs).toMatchObject({
    restoreOpenSessions: false,
    showKanbanStartApprovalOptions: true,
  });
  expect(localStorage.getItem("pivan.restore-open-sessions")).toBe("false");
});

it("shows reset consequences and cancels without requesting a restart", async () => {
  const store = createTestStore();
  store.dispatch(workspaceLoaded({ root: "/ws", epics: [], repos: [] }));
  for (const cockpitSessionId of [1, 2]) {
    store.dispatch(
      harnessSlice.actions.piRpcSessionRegistered({
        cockpitSessionId,
        rpcSessionId: `rpc-${cockpitSessionId}`,
      }),
    );
  }
  await renderSettings(store);
  expect(screen.getByText(/Pivan remembers \/ws across restarts/)).toBeVisible();
  expect(
    screen.getByText(/Reset is available while 2 GUI AI sessions are registered/),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Reset workspace" }));
  const confirmation = within(screen.getByRole("dialog", { name: "Reset workspace?" }));
  expect(
    confirmation.getByText(/Files in the workspace directory will not be deleted/),
  ).toBeVisible();
  expect(
    confirmation.getByText(/All 2 active GUI AI sessions will end.*startup setup will be required/),
  ).toBeVisible();
  fireEvent.click(confirmation.getByRole("button", { name: "Cancel" }));
  expect(screen.queryByRole("dialog", { name: "Reset workspace?" })).not.toBeInTheDocument();
  expect(settingsDialog()).toBeVisible();
  expect(invoke).not.toHaveBeenCalledWith("reset_workspace_and_restart");
});

it.each(["Escape", "other picker", "model change", "context change", "dispose"])(
  "retires pending Planner thinking on %s without changing either default",
  async (interruption) => {
    let finish!: (value: { models: typeof settingsModels }) => void;
    const catalog = new Promise<{ models: typeof settingsModels }>((resolve) => {
      finish = resolve;
    });
    invoke.mockImplementation(
      fakeSettingsNative({ pi_rpc_get_available_models_snapshot: () => catalog }),
    );
    const store = createTestStore();
    const { provider, id } = settingsModels[1];
    store.dispatch(
      uiPrefsSlice.actions.aiSessionDefaultChanged({
        role: "planner",
        field: "model",
        value: { provider, id },
      }),
    );
    const { onClose, unmount } = await renderSettings(store);
    expect(invoke).toHaveBeenCalledWith(
      "pi_rpc_get_available_models_snapshot",
      expect.objectContaining({ preparation: expect.objectContaining({ source: "general" }) }),
    );
    const thinking = aiSessions().getByRole("button", { name: "Choose Planner thinking level" });
    fireEvent.click(thinking);
    expect(thinking).toHaveAttribute("aria-busy", "true");
    if (interruption === "Escape") {
      fireEvent.keyDown(settingsDialog(), { key: "Escape" });
      expect(thinking).toHaveFocus();
    } else if (interruption === "other picker") {
      fireEvent.click(aiSessions().getByRole("button", { name: "Choose Implementation model" }));
      expect(screen.getByRole("dialog", { name: "Choose Implementation Model" })).toBeVisible();
    } else if (interruption === "model change") {
      act(() => {
        store.dispatch(
          uiPrefsSlice.actions.aiSessionDefaultChanged({
            role: "planner",
            field: "model",
            value: null,
          }),
        );
      });
    } else if (interruption === "context change") {
      act(() => {
        store.dispatch(workspaceLoaded({ root: "/new-workspace", epics: [], repos: [] }));
      });
    } else {
      unmount();
    }
    await act(async () => finish({ models: settingsModels }));
    expect(onClose).not.toHaveBeenCalled();
    expect(
      screen.queryByRole("dialog", { name: "Choose Planner Thinking Level" }),
    ).not.toBeInTheDocument();
    expect(store.getState().uiPrefs.aiSessionDefaults.planner.thinking).toBeNull();
    expect(store.getState().uiPrefs.aiSessionDefaults.implementation.thinking).toBeNull();
    expect(store.getState().uiPrefs.workspaceError).toBeNull();
  },
);

it("renders the workspace source switch with the saved per-root choice and a recoverable save error", async () => {
  const saved = new Map<string, boolean>();
  invoke.mockImplementation(
    fakeSettingsNative({
      get_workspace_source_available: ({ workspaceRoot }) =>
        saved.get(String(workspaceRoot)) ?? false,
      set_workspace_source_available: ({ workspaceRoot, enabled }) => {
        if (!enabled) throw new Error("disk is read-only");
        saved.set(String(workspaceRoot), true);
        return true;
      },
    }),
  );
  const { rerender } = renderWithProviders(
    <WorkspaceSourceAvailableSetting workspaceRoot={null} />,
  );
  const toggle = () => screen.getByRole("switch", { name: "Pivan source available for changes" });
  expect(toggle()).toBeDisabled();
  expect(invoke).not.toHaveBeenCalled();
  rerender(<WorkspaceSourceAvailableSetting key="/ws" workspaceRoot="/ws" />);
  await waitFor(() => expect(toggle()).toBeEnabled());
  expect(toggle()).toHaveAccessibleDescription(/new AI sessions in this workspace/);
  fireEvent.click(toggle());
  await waitFor(() => expect(toggle()).toBeChecked());
  expect(saved.get("/ws")).toBe(true);
  fireEvent.click(toggle());
  expect(await screen.findByRole("alert")).toHaveTextContent("disk is read-only");
  expect(toggle()).toBeChecked();
  expect(toggle()).toBeEnabled();
  rerender(<WorkspaceSourceAvailableSetting key="/other" workspaceRoot="/other" />);
  await waitFor(() => expect(toggle()).toBeEnabled());
  expect(toggle()).not.toBeChecked();
});

it("presents and edits the continuation limit and optional escalation model in their section", async () => {
  invoke.mockImplementation(
    fakeSettingsNative({ save_kanban_auto_continue: ({ settings }) => settings }),
  );
  renderWithProviders(<KanbanAutoContinueSettings />);
  const cap = screen.getByRole("combobox", { name: "Automatic continues" });
  await waitFor(() => expect(cap).toHaveValue("0"));
  expect(screen.getByText("None")).toBeVisible();
  expect(invoke).not.toHaveBeenCalledWith("save_kanban_auto_continue", expect.anything());
  fireEvent.change(cap, { target: { value: "1" } });
  await waitFor(() => expect(cap).toHaveValue("1"));
  fireEvent.click(screen.getByRole("button", { name: "Choose model" }));
  fireEvent.click(await screen.findByRole("option", { name: /example\/reasoning/ }));
  expect(await screen.findByText("example/reasoning")).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Clear" }));
  expect(await screen.findByText("None")).toBeVisible();
  expect(invoke).toHaveBeenLastCalledWith("save_kanban_auto_continue", {
    settings: { cap: 1, escalationModel: null },
  });
});
