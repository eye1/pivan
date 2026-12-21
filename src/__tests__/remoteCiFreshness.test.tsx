import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { remoteCiAge } from "../features/monitoring/domain/remoteCiFreshness";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";
import { openIndicatorDetails } from "./test-utils";
import type { BranchHealthSnapshot } from "../shared/monitoring";

const NOW = Date.parse("2026-11-05T20:02:00Z");
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("remote CI freshness and selected/retained evidence", () => {
  it("handles missing, invalid, future and elapsed times honestly", () => {
    expect(remoteCiAge(undefined, NOW)).toBe("never checked");
    expect(remoteCiAge(Number.NaN, NOW)).toBe("time unavailable");
    expect(remoteCiAge(Date.parse("2026-11-05T20:03:00Z"), NOW)).toBe("time is in the future");
    expect(remoteCiAge(Date.parse("2026-11-05T20:00:00Z"), NOW)).toBe("2 minutes ago");
  });
  it("advances without a snapshot, preserves disclosure/focus/exact Copy, and disposes the clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { clipboard: { writeText } });
    const snapshot = branchSnapshot();
    const { rerender, unmount } = render(
      <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
    );
    const indicator = screen.getByRole("status");
    openIndicatorDetails(indicator);
    const exact = screen.getByLabelText("Last checked: 2026-11-05T20:00:00Z");
    expect(exact).toHaveTextContent("2 minutes ago");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    const originalCopy = writeText.mock.calls[0][0];
    act(() => vi.advanceTimersByTime(60_000));
    expect(screen.getByRole("dialog")).toBeVisible();
    expect(indicator).toHaveFocus();
    expect(exact).toHaveTextContent("3 minutes ago");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copy details" })));
    expect(writeText.mock.calls[1][0]).toBe(originalCopy);
    expect(originalCopy).toContain("Last checked: 2026-11-05T20:00:00Z");
    rerender(
      <RemoteCiIndicator
        snapshot={branchSnapshot([], "/other")}
        inFlight={false}
        lastError={null}
      />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
    unmount();
    act(() => vi.advanceTimersByTime(Math.ceil(1_000 / 60)));
    expect(vi.getTimerCount()).toBe(0);
  });
  it("excludes archival 404 and retained links from the widget without deleting facts", () => {
    const snapshot = branchSnapshot([
      protectedBranch({ state: "passed", failures: {} }),
      protectedBranch({
        repository: "archival/source",
        state: "unavailable",
        error: "old HTTP 404",
      }),
    ]);
    const raw = snapshot.raw as BranchHealthSnapshot;
    raw.repositories[1].eligibility.state = "inactive";
    raw.summary = {
      enrolledRepositories: 2,
      activeRepositories: 1,
      branches: 1,
      attention: 0,
      pending: 0,
      unavailable: 0,
      retained: 1,
      notConfigured: 0,
    };
    const { rerender } = render(
      <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    rerender(
      <RemoteCiIndicator
        snapshot={snapshot}
        inFlight={false}
        lastError="current transport error"
      />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).not.toHaveTextContent(/archival|retained|HTTP 404/i);
    expect(screen.getAllByRole("link")).toHaveLength(1);
    expect(raw.repositories[1].branches.main.failures).not.toEqual({});
  });
  it("omits exact no-CI and historical PR contexts from normal health", () => {
    const snapshot = branchSnapshot([
      protectedBranch({
        state: "not-configured",
        failures: {},
        outcomes: {},
        configuration: {
          repository: "example/source",
          base: "main",
          hostedCi: false,
          checks: [],
          origin: "operator-declared",
        },
      }),
    ]);
    const { rerender } = render(
      <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
    );
    expect(screen.queryByRole("status")).toBeNull();
    rerender(
      <RemoteCiIndicator
        snapshot={snapshot}
        inFlight={false}
        lastError="current transport error"
      />,
    );
    openIndicatorDetails(screen.getByRole("status"));
    expect(screen.getByRole("dialog")).toHaveTextContent("Protected CI unavailable");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("example/source");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("operator-declared");
    const raw = snapshot.raw as BranchHealthSnapshot;
    const context = { workflowId: 3, event: "pull_request_target", ref: "main", pr: 7 };
    const scoped = protectedBranch({ branch: "PR #7 · pull_request_target · main", context });
    raw.repositories[0].contexts[JSON.stringify([3, context.event, "main", 7])] = scoped;
    raw.summary.retained = 1;
    rerender(
      <RemoteCiIndicator
        snapshot={{ ...snapshot }}
        inFlight={false}
        lastError="current transport error"
      />,
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("!");
    expect(screen.getByRole("dialog")).not.toHaveTextContent("PR #7");
    expect((snapshot.raw as BranchHealthSnapshot).repositories[0].contexts).toHaveProperty(
      JSON.stringify([3, context.event, "main", 7]),
    );
  });
});
