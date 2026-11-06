import { describe, expect, it } from "vitest";
import {
  remoteCiMonitorSlice,
  remoteCiMonitorSnapshotReceived,
  remoteCiMonitorSweepStarted,
} from "../features/monitoring/state/remoteCiMonitorSlice";
import { describeRemoteCiIndicator } from "../features/monitoring/domain/remoteCiIndicator";
import { branchHealth } from "../features/monitoring/domain/branchHealth";
import { createRemoteCiIdleSnapshot } from "../features/monitoring/domain/remoteCiMonitorPolicy";
import { branchSnapshot, protectedBranch } from "./factories/branchHealth";

const reducer = remoteCiMonitorSlice.reducer;

describe("last-known branch facts and current observation errors", () => {
  it("retains the original failure receipt/time when helper transport or persistence fails", () => {
    const original = branchSnapshot([protectedBranch({ state: "pending", recoveryPending: true })]);
    const before = structuredClone(original);
    const initial = reducer(undefined, remoteCiMonitorSnapshotReceived(original));
    const failed = {
      ...createRemoteCiIdleSnapshot("/ws", "2026-11-05T20:01:00Z"),
      state: "unavailable" as const,
      error: "store busy",
    };
    const next = reducer(initial, remoteCiMonitorSnapshotReceived(failed));
    expect(next.snapshot).toEqual(before);
    expect(next.lastSweepAt).toBe(failed.checkedAt);
    expect(next.lastError).toBe("store busy");
    const view = describeRemoteCiIndicator(next);
    expect(view.label).toBe("☁ CI ! 1");
    expect(view.tooltip).toContain("Unavailable · failure retained");
    expect(view.tooltip).not.toContain("Recovery pending");
    expect(original).toEqual(before);
  });
  it("rejects malformed current data without replacing known facts or claiming a fresh pass", () => {
    const original = branchSnapshot();
    const initial = reducer(undefined, remoteCiMonitorSnapshotReceived(original));
    const incoming = { ...original, checkedAt: "2026-11-05T20:02:00Z", raw: { schemaVersion: 99 } };
    const next = reducer(initial, remoteCiMonitorSnapshotReceived(incoming));
    expect(next.snapshot?.checkedAt).toBe(original.checkedAt);
    expect(next.lastSweepAt).toBe(incoming.checkedAt);
    expect(next.lastError).toContain("incompatible");
    expect(describeRemoteCiIndicator(next).label).toBe("☁ CI ! 1");
  });
  it("never treats an empty passing state as applicable CI proof", () => {
    const malformed = branchSnapshot([
      protectedBranch({ state: "passed", failures: {}, outcomes: {} }),
    ]);
    expect(branchHealth(malformed)).toBeNull();
    expect(
      describeRemoteCiIndicator({ snapshot: malformed, inFlight: false, lastError: null }).label,
    ).toBe("☁ CI —");
  });
  it("never transfers facts to another workspace", () => {
    const initial = reducer(undefined, remoteCiMonitorSnapshotReceived(branchSnapshot()));
    const started = reducer(initial, remoteCiMonitorSweepStarted("/other"));
    expect(started.snapshot).toBeNull();
    const next = reducer(
      started,
      remoteCiMonitorSnapshotReceived({
        ...createRemoteCiIdleSnapshot("/other", "now"),
        error: "unavailable",
      }),
    );
    expect(branchHealth(next.snapshot)).toBeNull();
    expect(describeRemoteCiIndicator(next).tooltip).not.toContain("example/source");
  });
});
