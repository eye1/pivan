import { describe, expect, it } from "vitest";
import {
  createObservationRegistry,
  projectSchedulerRows,
  SCHEDULER_JOBS,
} from "../shared/schedulerObservations";

describe("scheduler execution facts", () => {
  it("preserves the ordered inventory, ownership and validation/cleanup cadences", () => {
    expect(SCHEDULER_JOBS.map(({ id, owner }) => [id, owner])).toEqual([
      ["local-check", "native"],
      ["remote-ci", "native"],
      ["retention", "native"],
      ["git-background", "native"],
      ["process-cleanup", "frontend"],
      ["network-recovery", "frontend"],
      ["task-reconcile", "frontend"],
      ["session-receipts", "frontend"],
      ["session-liveness", "frontend"],
      ["heartbeat", "native"],
      ["memory", "frontend"],
    ]);
    expect(SCHEDULER_JOBS.find(({ id }) => id === "local-check")?.schedule).toBe(
      "Immediate; minimum 3 min between starts",
    );
    expect(SCHEDULER_JOBS.find(({ id }) => id === "retention")?.schedule).toBe(
      "Immediate; next-due delay up to 24h; coalesced hints (minimum 60s)",
    );
  });
  it("does not invent runs from registration, reads, inactive states or opportunities", () => {
    const registry = createObservationRegistry();
    const observer = registry.observe("git-background", "/A", "workspace", "triggered", () => 100);
    expect(
      projectSchedulerRows(registry.snapshot(), "/A", true).find(
        (row) => row.id === "git-background",
      )?.state,
    ).toBe("Never run");
    observer.active(false);
    expect(registry.snapshot()[0].latest).toBeNull();
    expect(observer.start()).toBeNull();
    expect(projectSchedulerRows(registry.snapshot(), "/A", true)).toHaveLength(
      SCHEDULER_JOBS.length,
    );
  });
  it("keeps the previous completed result during running/inactive and orders by attempt identity on clock rollback", () => {
    let now = 100;
    const registry = createObservationRegistry();
    const observer = registry.observe("remote-ci", "/A", "workspace", "60s", () => now);
    const first = observer.start();
    observer.finish(first, "failure");
    now = 90;
    const second = observer.start();
    expect(observer.start()).toBeNull();
    const running = projectSchedulerRows(registry.snapshot(), "/A", true).find(
      (row) => row.id === "remote-ci",
    )!;
    expect(running.state).toBe("Running");
    expect(running.latest?.attempt.outcome).toBe("failure");
    observer.finish(first, "success");
    expect(registry.snapshot()[0].current?.id).toBe(second);
    observer.finish(second, "success");
    observer.active(false);
    expect(registry.snapshot()[0].latest?.outcome).toBe("success");
    expect(
      projectSchedulerRows(registry.snapshot(), "/A", true).find((row) => row.id === "remote-ci")
        ?.state,
    ).toBe("Inactive");
  });
  it("rejects old lifetime and A→B→A completions and cannot hydrate a fresh registry", () => {
    const registry = createObservationRegistry();
    const old = registry.observe("process-cleanup", "/A", "workspace", "triggered", () => 1);
    const first = old.start();
    registry.retireWorkspace("/A");
    registry.observe("process-cleanup", "/B", "workspace", "triggered", () => 2);
    const replacement = registry.observe(
      "process-cleanup",
      "/A",
      "workspace",
      "triggered",
      () => 3,
    );
    const second = replacement.start();
    old.finish(first, "success");
    old.dispose();
    expect(registry.snapshot().find((cell) => cell.workspaceRoot === "/A")?.current?.id).toBe(
      second,
    );
    expect(registry.snapshot().find((cell) => cell.workspaceRoot === "/A")?.latest).toBeNull();
    expect(createObservationRegistry().snapshot()).toEqual([]);
  });
  it("groups session instances, attributes the latest by sequence and prunes only retired scopes", () => {
    const registry = createObservationRegistry(2);
    for (let i = 0; i < 10; i++) {
      const observer = registry.observe(
        "session-receipts",
        "/A",
        `session-${i}`,
        "1s",
        () => 100 - i,
      );
      observer.finish(observer.start(), "success");
      if (i < 7) observer.dispose();
    }
    expect(registry.snapshot()).toHaveLength(5);
    const row = projectSchedulerRows(registry.snapshot(), "/A", true).find(
      (row) => row.id === "session-receipts",
    )!;
    expect(row.activeCount).toBe(3);
    expect(row.latest?.instance).toBe("session-9");
    expect(
      projectSchedulerRows(registry.snapshot(), "/B", true).find(
        (row) => row.id === "session-receipts",
      )?.latest,
    ).toBeNull();
  });
  it("keeps cancellation/unavailable neutral and collection failure distinct from execution failure", () => {
    const registry = createObservationRegistry();
    const observer = registry.observe("memory", null, "app", "60s after completion", () => 1);
    observer.finish(observer.start(), "unavailable");
    const rows = projectSchedulerRows(registry.snapshot(), "/A", false);
    expect(rows.find((row) => row.id === "memory")?.latest?.attempt.outcome).toBe("unavailable");
    expect(rows.find((row) => row.id === "remote-ci")?.state).toBe("Unavailable");
    observer.start();
    observer.dispose();
    expect(registry.snapshot()[0].latest?.outcome).toBe("cancelled");
  });
  it("returns isolated snapshots instead of a second mutable state home", () => {
    const registry = createObservationRegistry();
    const observer = registry.observe("memory", null, "app", "60s", () => 1);
    observer.start();
    const snapshot = registry.snapshot();
    snapshot[0].active = false;
    snapshot[0].current!.id = 0;
    expect(registry.snapshot()[0].active).toBe(true);
    expect(registry.snapshot()[0].current?.id).not.toBe(0);
  });
});
