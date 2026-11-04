import { act, fireEvent, screen, within } from "@testing-library/react";
import { HarnessDivergenceIndicator } from "../features/preferences/ui/HarnessDivergenceIndicator";
import { NetworkAvailabilityIndicator } from "../features/monitoring/ui/NetworkAvailabilityIndicator";
import { selectHarnessDivergenceIndicator } from "../features/git/state/gitSelectors";
import { gitSlice } from "../features/git/state/gitSlice";
import { networkUnavailableDetected } from "../features/monitoring/state/networkAvailabilitySlice";
import type { GitRepoStatus } from "../shared/git";
import { openIndicatorDetails, renderWithProviders } from "./test-utils";
import { describe, expect, it, vi } from "vitest";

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

  it("renders split ahead-plus-behind divergence next to the network indicator without conflating them", () => {
    const { store } = renderWithProviders(
      <>
        <HarnessDivergenceIndicator />
        <NetworkAvailabilityIndicator />
      </>,
    );

    act(() => {
      store.dispatch(
        gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 1, behindBy: 3 })]),
      );
      store.dispatch(
        networkUnavailableDetected({
          classification: {
            kind: "ssh",
            dependency: "git",
            summary: "ssh: connect to host github.com port 22",
          },
          sourceAction: "scheduled-refresh",
          failedAt: Date.UTC(2026, 5, 30, 9, 15),
        }),
      );
    });

    expect(
      screen.getByRole("status", {
        name: /harness git divergence: 1 commit ahead and 3 commits behind origin\/main/i,
      }).textContent,
    ).toBe("Git ⇅ 1/3");
    expect(
      screen.getByRole("status", { name: /git network unavailable from scheduled-refresh/i })
        .textContent,
    ).toBe("Net offline");
  });
});
