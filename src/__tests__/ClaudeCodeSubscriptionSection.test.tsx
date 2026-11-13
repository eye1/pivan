import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { ClaudeCodeSubscriptionSection } from "../features/preferences/ui/ClaudeCodeSubscriptionSection";
import { renderWithProviders } from "./test-utils";
import { createTestStore } from "./factories/store";
import { makeWorkspaceSummary } from "./factories/workspace";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import {
  uiPrefsSlice,
  claudeCodeRequested,
  claudeCodeReceived,
} from "../store/slices/uiPrefsSlice";
import { applyClaudeCodeSubscription } from "../store/thunks/claudeCodeSubscriptionThunks";
import type { ClaudeCodeSubscriptionSnapshot } from "../shared/claudeCodeSubscription";
import {
  getClaudeCodeSubscription,
  saveClaudeCodeSubscription,
  recheckClaudeCodeSubscription,
} from "../services/claudeCodeSubscription";

vi.mock("../services/claudeCodeSubscription", () => ({
  getClaudeCodeSubscription: vi.fn(),
  saveClaudeCodeSubscription: vi.fn(),
  recheckClaudeCodeSubscription: vi.fn(),
}));
const off: ClaudeCodeSubscriptionSnapshot = {
  enabled: false,
  revision: 0,
  presence: "present",
  reason: null,
};
const get = vi.mocked(getClaudeCodeSubscription);
const save = vi.mocked(saveClaudeCodeSubscription);
const recheck = vi.mocked(recheckClaudeCodeSubscription);
function renderSection(store = createTestStore()) {
  return { ...renderWithProviders(<ClaudeCodeSubscriptionSection />, { store }), store };
}
beforeEach(() => {
  vi.resetAllMocks();
  get.mockResolvedValue(off);
});

describe("Claude Code opt-in Settings", () => {
  it("explains the CLI route and availability risk without requiring disclosure", async () => {
    renderSection();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    expect(screen.getByRole("heading", { name: "Claude Code" })).toBeInTheDocument();
    const explanation = screen.getByText(/Pi routes subscription requests/);
    expect(explanation).toBeVisible();
    expect(explanation).toHaveTextContent(/separately installed official Claude Code CLI/);
    expect(explanation).toHaveTextContent(/not the direct provider route/);
    expect(explanation).toHaveTextContent(/sign in to the CLI separately/);
    expect(explanation).toHaveTextContent(/billing rules can change.*may stop working/);
    expect(explanation).toHaveTextContent(/telemetry.*privacy opt-outs.*Pi owns conversations/);
    expect(
      screen.getByText("Warning and integration details").closest("details"),
    ).not.toHaveAttribute("open");
    expect(screen.getByRole("region", { name: "Claude Code" })).not.toHaveTextContent(
      /experimental/i,
    );
  });
  it("reads cached presence on reopen without rechecking, changing model/session or browser persistence", async () => {
    const { store, unmount } = renderSection();
    const original = store.getState();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("checkbox")).toHaveAccessibleDescription(
      /App-wide.*future Pi processes.*Resume/,
    );
    unmount();
    renderSection(store);
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(recheck).not.toHaveBeenCalled();
    expect(store.getState().uiPrefs.defaultPiModel).toEqual(original.uiPrefs.defaultPiModel);
    expect(store.getState().harness).toEqual(original.harness);
    expect(localStorage.getItem("pivan.claude-code")).toBeNull();
  });
  it("keeps the app-wide acknowledgment when the selected workspace changes without another check", async () => {
    get.mockResolvedValue({ ...off, enabled: true });
    const { store } = renderSection();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeChecked());
    act(() =>
      store.dispatch(
        workspaceLoaded(makeWorkspaceSummary({ root: "/other-disposable-workspace" })),
      ),
    );
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(store.getState().uiPrefs.claudeCode.value?.enabled).toBe(true);
    expect(get).toHaveBeenCalledTimes(1);
    expect(recheck).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
  });
  it("confirms save before showing On and retains it across dismissal and passive reread", async () => {
    let acknowledge!: (value: ClaudeCodeSubscriptionSnapshot) => void;
    save.mockImplementation(
      () =>
        new Promise((resolve) => {
          acknowledge = resolve;
        }),
    );
    const { store, unmount } = renderSection();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    expect(screen.getByRole("checkbox")).toBeDisabled();
    unmount();
    renderSection(store);
    expect(get).toHaveBeenCalledTimes(1);
    await act(async () => acknowledge({ ...off, enabled: true, revision: 1 }));
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(screen.getByRole("status")).toHaveTextContent("saved");
    expect(save).toHaveBeenCalledWith(true, 0);
    expect(recheck).not.toHaveBeenCalled();
  });
  it.each(["missing", "unknown", "checking"] as const)(
    "blocks enabling for %s and explicitly recovers via Recheck",
    async (presence) => {
      get.mockResolvedValue({
        ...off,
        presence,
        reason: "Install or verify the CLI, then Recheck.",
      });
      recheck.mockResolvedValue(off);
      renderSection();
      await screen.findByText("Install or verify the CLI, then Recheck.");
      expect(screen.getByRole("checkbox")).toBeDisabled();
      expect(screen.getByText(/separately installed official Claude Code CLI/)).toBeVisible();
      fireEvent.click(screen.getByRole("button", { name: "Recheck" }));
      await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
      expect(recheck).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: "Recheck" })).not.toBeInTheDocument();
      expect(save).not.toHaveBeenCalled();
    },
  );
  it("always allows saved On to be disabled even when the CLI is absent", async () => {
    get.mockResolvedValue({ ...off, enabled: true, presence: "missing" });
    save.mockResolvedValue({ ...off, revision: 1, presence: "missing" });
    renderSection();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    expect(screen.getByRole("checkbox")).toBeChecked();
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() => expect(save).toHaveBeenCalledWith(false, 0));
    await waitFor(() => expect(screen.getByRole("checkbox")).not.toBeChecked());
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });
  it("retains last confirmed choice on save failure and does not fabricate Off on read failure", async () => {
    save.mockRejectedValue(new Error("Cannot save settings"));
    const { unmount } = renderSection();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    fireEvent.click(screen.getByRole("checkbox"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot save settings");
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    unmount();
    get.mockRejectedValue(new Error("Malformed saved file"));
    const { store } = renderSection();
    expect(await screen.findByRole("alert")).toHaveTextContent("Malformed saved file");
    expect(store.getState().uiPrefs.claudeCode.value).toBeNull();
    expect(screen.getByRole("checkbox")).toBeDisabled();
  });
  it("allows installed/signed-out enabling without claiming authentication, and preserves warning links", async () => {
    renderSection();
    await waitFor(() => expect(screen.getByRole("checkbox")).toBeEnabled());
    expect(screen.getByText(/Presence is not login or subscription access/)).toBeInTheDocument();
    const disclosure = screen.getByText("Warning and integration details");
    expect(disclosure.tagName).toBe("SUMMARY");
    expect(screen.getByText(/In May 2026 Anthropic/)).toHaveTextContent(/Agent SDK credit/);
    expect(screen.getByRole("link", { name: "announced", hidden: true })).toHaveAttribute(
      "href",
      "https://support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan",
    );
    expect(screen.getByRole("link", { name: "write-up", hidden: true })).toHaveAttribute(
      "href",
      "https://zed.dev/blog/anthropic-subscription-changes",
    );
  });
  it("rejects stale responses and excludes save/recheck overlap without workspace-scoping the choice", async () => {
    const store = createTestStore();
    store.dispatch(claudeCodeRequested({ requestId: "old", operation: "read" }));
    store.dispatch(claudeCodeRequested({ requestId: "new", operation: "save" }));
    store.dispatch(claudeCodeReceived({ requestId: "old", value: off }));
    expect(store.getState().uiPrefs.claudeCode.value).toBeNull();
    await store.dispatch(applyClaudeCodeSubscription({ kind: "read" }));
    expect(get).not.toHaveBeenCalled();
    store.dispatch(claudeCodeReceived({ requestId: "new", value: { ...off, enabled: true } }));
    expect(store.getState().uiPrefs.claudeCode.value?.enabled).toBe(true);
    expect(uiPrefsSlice.getInitialState().claudeCode.value).toBeNull();
  });
});
