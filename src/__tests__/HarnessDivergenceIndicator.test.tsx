import { act, cleanup, fireEvent, screen, within } from "@testing-library/react";
import { HarnessDivergenceIndicator } from "../features/preferences/ui/HarnessDivergenceIndicator";
import { selectHarnessDivergenceIndicator } from "../features/git/state/gitSelectors";
import { gitSlice } from "../features/git/state/gitSlice";
import type { GitRepoStatus } from "../shared/git";
import { openIndicatorDetails, renderWithProviders } from "./test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceLoaded } from "../features/workspace/state/workspaceSlice";
import { makeWorkspaceSummary } from "./factories/workspace";

function admitDivergence() {
  act(() => vi.advanceTimersByTime(5_000));
}

function openStatusDetails(trigger: HTMLElement): HTMLElement {
  openIndicatorDetails(trigger);
  const details = document.querySelector(".status-details-text") as HTMLElement | null;
  expect(details).toBeTruthy();
  return details as HTMLElement;
}

function harnessStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/workspace/pivan-workspace",
    displayName: "pivan-workspace",
    rootKind: "harness-control",
    rootKindLabel: "Harness control root",
    repoName: "pivan-workspace",
    worktreeName: null,
    branch: "main",
    upstream: "origin/main",
    aheadBy: 0,
    behindBy: 0,
    files: [],
    ...overrides,
  };
}

describe("HarnessDivergenceIndicator", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("never mounts a badge during repeated short operational push convergence", () => {
    const { store, unmount } = renderWithProviders(<HarnessDivergenceIndicator />);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      act(() => {
        store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1 })]));
      });
      expect(screen.queryByRole("status")).toBeNull();
      act(() => vi.advanceTimersByTime(1_000));
      expect(screen.queryByRole("status")).toBeNull();
      act(() => {
        store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus()]));
      });
      act(() => vi.advanceTimersByTime(10_000));
      expect(screen.queryByRole("status")).toBeNull();
    }
    unmount();
  });
  it("admits sustained counts at five seconds without snapshot churn starvation and keeps latest details", () => {
    const { store } = renderWithProviders(<HarnessDivergenceIndicator />);
    const publish = (aheadBy: number, behindBy = 0) =>
      act(() => {
        store.dispatch(
          gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy, behindBy })]),
        );
      });
    publish(1);
    act(() => vi.advanceTimersByTime(4_999));
    publish(2, 1);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toHaveTextContent("Git ⇅ 2/1");
    publish(3);
    expect(screen.getByRole("status")).toHaveTextContent("Git ↑3");
    expect(openStatusDetails(screen.getByRole("status"))).toHaveTextContent("3 commits ahead");
    publish(0);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    publish(1);
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(4_999));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toHaveTextContent("Git ↑1");
  });

  it("cancels just before admission, resets identity changes and disposes pending work on unmount", () => {
    const { store, unmount } = renderWithProviders(<HarnessDivergenceIndicator />);
    const publish = (overrides: Partial<GitRepoStatus>) =>
      act(() => {
        store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus(overrides)]));
      });
    publish({ aheadBy: 1 });
    act(() => vi.advanceTimersByTime(4_999));
    publish({});
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("status")).toBeNull();
    publish({ behindBy: 1 });
    act(() => vi.advanceTimersByTime(4_999));
    publish({ behindBy: 2, repoRoot: "/other-checkout" });
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(4_998));
    publish({ behindBy: 2, repoRoot: "/other-checkout", branch: "other" });
    act(() => vi.advanceTimersByTime(1));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => store.dispatch(workspaceLoaded(makeWorkspaceSummary({ root: "/other-workspace" }))));
    expect(screen.queryByRole("status")).toBeNull();
    publish({ aheadBy: 1 });
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(10_000));
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("shows an explicit failure immediately during convergence and starts a fresh grace period after recovery", () => {
    const { store } = renderWithProviders(<HarnessDivergenceIndicator />);
    act(() =>
      store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1 })])),
    );
    act(() => vi.advanceTimersByTime(1_000));
    act(() =>
      store.dispatch(
        gitSlice.actions.gitSyncDiagnosticSet({
          source: "harness-cleanup",
          severity: "error",
          message: "push failed: authentication refused",
          retryable: false,
          updatedAt: 123,
        }),
      ),
    );
    expect(screen.getByRole("status")).toHaveTextContent("Git issue");
    act(() => vi.advanceTimersByTime(10_000));
    act(() => store.dispatch(gitSlice.actions.gitSyncDiagnosticCleared()));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(4_999));
    expect(screen.queryByRole("status")).toBeNull();
    act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("status")).toHaveTextContent("Git ↑1");
  });

  it("is hidden when harness checkout has no branch divergence", () => {
    renderWithProviders(<HarnessDivergenceIndicator />);
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("renders ahead-only divergence with status wording when no repair handler is supplied", () => {
    const { store } = renderWithProviders(<HarnessDivergenceIndicator />);

    act(() => {
      store.dispatch(
        gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1, behindBy: 0 })]),
      );
    });

    admitDivergence();
    const indicator = screen.getByRole("status", {
      name: /harness git divergence: 1 commit ahead of origin\/main/i,
    });
    expect(indicator.textContent).toBe("Git ↑1");
    expect(indicator).not.toHaveAttribute("title");
    expect(indicator).toHaveAttribute("tabindex", "0");
    const details = openStatusDetails(indicator);
    expect(details.textContent).toContain("main ↔ origin/main");
    expect(details.textContent).toContain("inspect local commits");
    expect(screen.queryByText("Click to open repair session.")).toBeNull();
    expect(indicator).not.toHaveClass("harness-divergence-indicator--repair");
  });

  it.each([{ aheadBy: 1 }, { behindBy: 2 }, { aheadBy: 1, behindBy: 2 }])(
    "renders a badge-only repair affordance for divergence %j",
    (counts) => {
      const onRequestRepairSession = vi.fn();
      const { store } = renderWithProviders(
        <HarnessDivergenceIndicator onRequestRepairSession={onRequestRepairSession} />,
      );

      act(() => {
        store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus(counts)]));
      });

      admitDivergence();
      const button = screen.getByRole("button", {
        name: /harness git.*click to open repair session/i,
      });
      expect(button).toHaveClass("harness-divergence-indicator--repair");
      expect(button).toHaveAccessibleName(/Click to open repair session/);
      openStatusDetails(button);
      expect(screen.getByText("Click to open repair session.")).toBeVisible();
      expect(within(screen.getByRole("dialog")).getAllByRole("button")).toHaveLength(2);
      expect(onRequestRepairSession).not.toHaveBeenCalled();
      fireEvent.keyDown(button, { key: "Escape" });

      fireEvent.click(button);
      expect(onRequestRepairSession).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("dialog")).toBeNull();
    },
  );

  it("copies exact current diagnostics without repair and removes hints with the callback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const repair = vi.fn();
    const { store, rerender } = renderWithProviders(
      <HarnessDivergenceIndicator onRequestRepairSession={repair} />,
    );
    act(() => {
      store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1 })]));
    });
    admitDivergence();
    const view = selectHarnessDivergenceIndicator(store.getState());
    if (!view.visible) throw new Error("Expected actionable divergence fixture");
    const raw = view.tooltip;
    openStatusDetails(screen.getByRole("button", { name: /click to open repair/i }));
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await act(async () => {});
    expect(writeText).toHaveBeenLastCalledWith(raw);
    expect(repair).not.toHaveBeenCalled();
    rerender(<HarnessDivergenceIndicator />);
    const passive = screen.getByRole("status");
    openStatusDetails(passive);
    expect(passive).not.toHaveClass("harness-divergence-indicator--repair");
    expect(passive).not.toHaveAccessibleName(/repair/i);
    expect(screen.queryByText("Click to open repair session.")).toBeNull();
    expect(document.querySelector(".status-details-text")?.textContent).toBe(
      raw.split("\n").join(""),
    );
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
  });

  it("renders behind-only divergence and clears when counts return to zero", () => {
    const { store } = renderWithProviders(<HarnessDivergenceIndicator />);

    act(() => {
      store.dispatch(
        gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 0, behindBy: 2 })]),
      );
    });

    admitDivergence();
    expect(screen.getByRole("status", { name: /2 commits behind origin\/main/i }).textContent).toBe(
      "Git ↓2",
    );

    act(() => {
      store.dispatch(gitSlice.actions.allReposGitStatusLoaded([harnessStatus()]));
    });

    expect(screen.queryByText("Git ↓2")).toBeNull();
  });

  it("prioritizes a toolbar git diagnostic while preserving divergence details in the tooltip", () => {
    const onRequestRepairSession = vi.fn();
    const { store } = renderWithProviders(
      <HarnessDivergenceIndicator onRequestRepairSession={onRequestRepairSession} />,
    );

    act(() => {
      store.dispatch(
        gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1, behindBy: 3 })]),
      );
      store.dispatch(
        gitSlice.actions.gitSyncDiagnosticSet({
          source: "harness-cleanup",
          severity: "error",
          message: "Harness git cleanup failed after /ws/README.md: push failed",
          retryable: false,
          updatedAt: 123,
        }),
      );
    });

    const button = screen.getByRole("button", {
      name: /harness git diagnostic: harness git cleanup failed/i,
    });
    expect(button).toHaveTextContent("Git issue");
    const diagnosticDetails = openStatusDetails(button);
    expect(diagnosticDetails.textContent).toContain("1 commit ahead and 3 commits behind");

    fireEvent.click(button);
    expect(onRequestRepairSession).toHaveBeenCalledTimes(1);
  });

  it("retains divergence details alongside an owner-specific network diagnostic", () => {
    const { store } = renderWithProviders(<HarnessDivergenceIndicator />);

    act(() => {
      store.dispatch(
        gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1, behindBy: 3 })]),
      );
      store.dispatch(
        gitSlice.actions.gitSyncDiagnosticSet({
          source: "harness-cleanup",
          severity: "error",
          message: "ssh: connect to host github.com port 22",
          retryable: false,
          updatedAt: Date.UTC(2026, 5, 30, 9, 15),
        }),
      );
    });

    const button = screen.getByRole("status", { name: /ssh: connect to host github.com port 22/i });
    expect(button).toHaveTextContent("Git issue");
    expect(openStatusDetails(button).textContent).toContain("1 commit ahead and 3 commits behind");
    expect(screen.queryByText("Net offline")).not.toBeInTheDocument();
  });
});
