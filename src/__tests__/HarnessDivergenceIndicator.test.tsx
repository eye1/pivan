import { act, fireEvent, screen } from "@testing-library/react";
import { HarnessDivergenceIndicator } from "../features/preferences/ui/HarnessDivergenceIndicator";
import { NetworkAvailabilityIndicator } from "../features/monitoring/ui/NetworkAvailabilityIndicator";
import { gitSlice } from "../features/git/state/gitSlice";
import { networkUnavailableDetected } from "../features/monitoring/state/networkAvailabilitySlice";
import type { GitRepoStatus } from "../shared/git";
import { renderWithProviders } from "./test-utils";
import { describe, expect, it, vi } from "vitest";

function openStatusDetails(trigger: HTMLElement): HTMLElement {
  fireEvent.focus(trigger);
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
    const details = openStatusDetails(indicator);
    expect(details.textContent).toContain("main ↔ origin/main");
    expect(details.textContent).toContain("inspect local commits");
  });

  it("renders a clickable repair-session affordance when a repair handler is supplied", () => {
    const onRequestRepairSession = vi.fn();
    const { store } = renderWithProviders(
      <HarnessDivergenceIndicator onRequestRepairSession={onRequestRepairSession} />,
    );

    act(() => {
      store.dispatch(
        gitSlice.actions.allReposGitStatusLoaded([harnessStatus({ aheadBy: 0, behindBy: 2 })]),
      );
    });

    const button = screen.getByRole("button", {
      name: /start guided harness sync repair ai session/i,
    });
    expect(button).toHaveTextContent("Git ↓2");
    expect(button.getAttribute("aria-label")).toContain(
      "Start guided harness sync repair AI session",
    );

    fireEvent.click(button);
    expect(onRequestRepairSession).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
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
