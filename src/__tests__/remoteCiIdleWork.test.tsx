import { act, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { BranchHealthSnapshot } from "../shared/monitoring";
import { openIndicatorDetails } from "./test-utils";
import * as indicatorDomain from "../features/monitoring/domain/remoteCiIndicator";
import { RemoteCiIndicator } from "../features/monitoring/ui/RemoteCiIndicator";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";

const NOW = Date.parse("2026-11-05T20:02:00Z");
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it("does no clock-driven validation/report work while healthy and hidden", () => {
  const snapshot = branchSnapshot(
    Array.from({ length: 8 }, (_, index) =>
      protectedBranch({ repository: `example/source-${index}`, state: "passed", failures: {} }),
    ),
  );
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const describe = vi.spyOn(indicatorDomain, "describeRemoteCiIndicator");
  const { unmount } = render(
    <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
  );
  expect(screen.queryByRole("status")).toBeNull();
  const initialCalls = describe.mock.calls.length;
  for (let index = 0; index < 4; index++) act(() => vi.advanceTimersByTime(30_000));
  expect(describe.mock.calls.length - initialCalls).toBe(0);
  expect(vi.getTimerCount()).toBe(0);
  unmount();
});

it.each(["pending", "empty"])("does not keep an idle clock for hidden %s state", (state) => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const snapshot = branchSnapshot(
    state === "empty" ? [] : [protectedBranch({ state: "pending", failures: {} })],
  );
  const { unmount } = render(
    <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  unmount();
});

it("shows fresh errors/failures immediately after hidden idle and disposes on recovery/workspace change", () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const healthy = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
  const { rerender, unmount } = render(
    <RemoteCiIndicator snapshot={healthy} inFlight={false} lastError={null} />,
  );
  act(() => vi.advanceTimersByTime(3600_000));
  rerender(<RemoteCiIndicator snapshot={healthy} inFlight={false} lastError="transport refused" />);
  expect(screen.getByRole("status")).toBeVisible();
  expect(vi.getTimerCount()).toBe(1);
  openIndicatorDetails(screen.getByRole("status"));
  // jsdom focus queues a zero-delay selectionchange, independently of our clock.
  act(() => vi.advanceTimersByTime(0));
  expect(screen.getByLabelText("Last checked: 2026-11-05T20:00:00Z")).toHaveTextContent(
    "1 hour ago",
  );
  rerender(<RemoteCiIndicator snapshot={healthy} inFlight={false} lastError={null} />);
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  rerender(<RemoteCiIndicator snapshot={branchSnapshot()} inFlight={false} lastError={null} />);
  expect(screen.getByRole("status")).toHaveTextContent("!");
  expect(vi.getTimerCount()).toBe(1);
  rerender(
    <RemoteCiIndicator snapshot={branchSnapshot([], "/other")} inFlight={false} lastError={null} />,
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(vi.getTimerCount()).toBe(0);
  unmount();
});

it("paints a fresh valid check immediately after a long healthy hidden period", () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const { rerender, unmount } = render(
    <RemoteCiIndicator snapshot={branchSnapshot([])} inFlight={false} lastError={null} />,
  );
  act(() => vi.advanceTimersByTime(3600_000));
  const checkedAt = new Date(NOW + 3600_000).toISOString();
  rerender(
    <RemoteCiIndicator
      snapshot={branchSnapshot([protectedBranch({ checkedAt })])}
      inFlight={false}
      lastError={null}
    />,
  );
  openIndicatorDetails(screen.getByRole("status"));
  act(() => vi.advanceTimersByTime(0));
  expect(screen.getByLabelText(`Last checked: ${checkedAt}`)).toHaveTextContent("just now");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("keeps time-dependent last-good relevance correct at 72h, future dates and clock rollback", () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const snapshot = branchSnapshot();
  const raw = snapshot.raw as BranchHealthSnapshot;
  raw.repositories[0].eligibility = {
    state: "unknown",
    checkedAt: raw.checkedAt,
    references: [
      {
        taskPath: "/ws/epics/E0005/T1689",
        status: "✅ Done",
        closedAt: new Date(NOW - 72 * 3600_000 + 15_000).toISOString(),
        base: "main",
      },
    ],
  };
  raw.summary = {
    ...raw.summary,
    activeRepositories: 0,
    branches: 0,
    attention: 0,
    unavailable: 1,
    retained: 1,
  };
  const { rerender, unmount } = render(
    <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
  );
  expect(screen.getByRole("status")).toHaveTextContent("!");
  act(() => vi.advanceTimersByTime(30_000));
  expect(screen.queryByRole("status")).toBeNull();
  // Unlike stable active healthy facts, this hidden projection can change with time.
  expect(vi.getTimerCount()).toBe(1);
  vi.setSystemTime(NOW - 30_000);
  act(() => vi.advanceTimersByTime(30_000));
  expect(screen.getByRole("status")).toHaveTextContent("!");
  const future = structuredClone(snapshot);
  (future.raw as BranchHealthSnapshot).repositories[0].eligibility.references[0].closedAt =
    new Date(Date.now() + 15_000).toISOString();
  rerender(<RemoteCiIndicator snapshot={future} inFlight={false} lastError={null} />);
  expect(screen.queryByRole("status")).toBeNull();
  act(() => vi.advanceTimersByTime(30_000));
  expect(screen.getByRole("status")).toHaveTextContent("!");
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});

it("still validates incompatible fresh payloads instead of trusting a healthy summary", () => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  const snapshot = branchSnapshot([protectedBranch({ state: "passed", failures: {} })]);
  const { rerender, unmount } = render(
    <RemoteCiIndicator snapshot={snapshot} inFlight={false} lastError={null} />,
  );
  const invalid = {
    ...snapshot,
    raw: { ...(snapshot.raw as BranchHealthSnapshot), schemaVersion: 99 },
  };
  rerender(<RemoteCiIndicator snapshot={invalid} inFlight={false} lastError={null} />);
  expect(screen.getByRole("status")).toHaveAccessibleDescription("Protected CI unavailable");
  expect(vi.getTimerCount()).toBe(1);
  unmount();
  expect(vi.getTimerCount()).toBe(0);
});
