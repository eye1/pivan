import { describe, expect, it } from "vitest";
import {
  createObservationRegistry,
  projectSchedulerRows,
  projectSessionMaintenance,
  SCHEDULER_JOBS,
  type JobObservation,
} from "../shared/schedulerObservations";

describe("Session maintenance projection", () => {
  const project = (
    registry: ReturnType<typeof createObservationRegistry>,
    root: string | null = "/A",
    available = true,
  ) => projectSessionMaintenance(projectSchedulerRows(registry.snapshot(), root, available));

  it.each([true, false])(
    "retains independent failures with newer peer success (receipts fail: %s)",
    (receiptsFail) => {
      const registry = createObservationRegistry();
      let now = 100;
      const failedJob = receiptsFail ? "session-receipts" : "session-liveness";
      const peer = receiptsFail ? "session-liveness" : "session-receipts";
      const failed = registry.observe(failedJob, "/A", "session-old", "cadence", () => now);
      failed.finish(failed.start(), "failure");
      now = 90; // Attempt order, not wall clock, owns retained latest facts.
      const success = registry.observe(peer, "/A", "session-new", "cadence", () => now);
      success.finish(success.start(), "success");
      const sameCheckPeer = registry.observe(
        failedJob,
        "/A",
        "another-session",
        "cadence",
        () => now,
      );
      sameCheckPeer.finish(sameCheckPeer.start(), "success");
      const snapshot = registry.snapshot();
      expect(project(registry)).toMatchObject({ failureCount: 1, monitoringCount: 3, running: [] });
      expect(project(registry).review.map(({ cell }) => cell.instance)).toEqual(["session-old"]);
      failed.start();
      expect(project(registry).failureCount).toBe(1);
      expect(project(registry).running).toHaveLength(1);
      expect(project(registry).review[0].cell.current).not.toBeNull();
      failed.finish(
        registry.snapshot().find((cell) => cell.instance === "session-old")!.current!.id,
        "failure",
      );
      failed.active(false);
      expect(project(registry)).toMatchObject({ failureCount: 1, running: [] });
      expect(project(registry).history).toHaveLength(0);
      expect(
        project(registry)
          .checks.find((row) => row.id === failedJob)
          ?.instances.find((cell) => cell.instance === "session-old")?.active,
      ).toBe(false);
      failed.active(true);
      failed.finish(failed.start(), "success");
      expect(project(registry).failureCount).toBe(0); // Not an indefinite failure ledger.
      expect(snapshot[0].latest?.outcome).toBe("failure");
    },
  );

  it("keeps inactive/never-run/cancelled/unavailable distinct, pure and scoped through A→B→A", () => {
    const registry = createObservationRegistry();
    expect(project(registry)).toMatchObject({
      failureCount: 0,
      monitoringCount: 0,
      running: [],
      observationCount: 0,
    });
    const receipts = registry.observe("session-receipts", "/A", "a", "1s", () => 1);
    expect(project(registry).eligible[0].cell.latest).toBeNull();
    receipts.finish(receipts.start(), "cancelled");
    const live = registry.observe("session-liveness", "/A", "b", "15s", () => 1);
    live.finish(live.start(), "unavailable");
    receipts.active(false);
    live.active(false);
    const original = registry.snapshot();
    const group = project(registry, "/A", false);
    expect(group.history.map(({ cell }) => cell.latest?.outcome)).toEqual(["cancelled"]);
    expect(group.review.map(({ cell }) => cell.latest?.outcome)).toEqual(["unavailable"]);
    expect(group.unavailableCount).toBe(1);
    expect(group.failureCount).toBe(0);
    expect(registry.snapshot()).toEqual(original);
    registry.retireWorkspace("/A");
    const foreign = registry.observe("session-liveness", "/B", "foreign", "15s", () => 2);
    foreign.finish(foreign.start(), "failure");
    for (const root of [null, "/A", "/B", "/A"]) {
      expect(project(registry, root).failureCount).toBe(root === "/B" ? 1 : 0);
      expect(
        project(registry, root)
          .checks.flatMap((row) => row.instances)
          .every((cell) => cell.workspaceRoot === root),
      ).toBe(true);
    }
  });
});

it("counts distinct workspace/session monitoring while preserving check attempts independently", () => {
  const registry = createObservationRegistry();
  const a = registry.observe("session-receipts", "/A", "same", "1s", () => 1);
  const b = registry.observe("session-liveness", "/A", "same", "15s", () => 1);
  a.start();
  b.start();
  const rows = projectSchedulerRows(registry.snapshot(), "/A", true);
  const original = structuredClone(rows);
  const group = projectSessionMaintenance(rows);
  expect(group.monitoringCount).toBe(1);
  expect(group.running).toHaveLength(2);
  expect(group.eligible).toHaveLength(2);
  expect(group.history).toHaveLength(0);
  expect(rows).toEqual(original);
  expect(
    projectSessionMaintenance(projectSchedulerRows(registry.snapshot(), null, true))
      .observationCount,
  ).toBe(0);
});

describe("scheduler execution facts", () => {
  it("preserves the ordered inventory, ownership and validation/cleanup cadences", () => {
    expect(SCHEDULER_JOBS.map(({ id, owner }) => [id, owner])).toEqual([
      ["remote-ci", "native"],
      ["local-check", "native"],
      ["git-background", "native"],
      ["artifact-backup", "native"],
      ["storage-usage", "native"],
      ["retention", "native"],
      ["process-cleanup", "frontend"],
      ["heartbeat", "native"],
      ["memory", "frontend"],
      ["task-reconcile", "frontend"],
      ["session-receipts", "frontend"],
      ["session-liveness", "frontend"],
      ["network-recovery", "frontend"],
    ]);
    expect(SCHEDULER_JOBS.find(({ id }) => id === "local-check")?.schedule).toBe(
      "Immediate; minimum 3 min between starts",
    );
    expect(SCHEDULER_JOBS.find(({ id }) => id === "storage-usage")?.schedule).toBe(
      "Initial; 5 min after completion",
    );
    expect(SCHEDULER_JOBS.find(({ id }) => id === "retention")?.schedule).toBe(
      "Immediate at open/resume; hourly after completion",
    );
  });
  it("keeps every row in static interest order across scope, health, polling and clock rollback", () => {
    const expected = [
      "remote-ci",
      "local-check",
      "git-background",
      "artifact-backup",
      "storage-usage",
      "retention",
      "process-cleanup",
      "heartbeat",
      "memory",
      "task-reconcile",
      "session-receipts",
      "session-liveness",
      "network-recovery",
    ];
    const registry = createObservationRegistry();
    let now = 100;
    const observers = SCHEDULER_JOBS.map(({ id, schedule }) =>
      registry.observe(id, "/A", "workspace", schedule, () => now),
    );
    const assertOrder = (snapshot: JobObservation[]) => {
      const original = structuredClone(snapshot);
      for (const root of [null, "/A", "/B", "/A"])
        for (const available of [false, true])
          expect(projectSchedulerRows(snapshot, root, available).map(({ id }) => id)).toEqual(
            expected,
          );
      expect(snapshot).toEqual(original);
    };
    assertOrder([]);
    assertOrder(registry.snapshot());
    for (const outcome of ["failure", "success", "cancelled", "unavailable"] as const) {
      for (const observer of observers) observer.finish(observer.start(), outcome);
      now -= 10;
      assertOrder(registry.snapshot());
      for (const observer of observers) observer.start();
      assertOrder(registry.snapshot()); // Running retains the previous result.
      for (const observer of observers) observer.dispose();
      assertOrder(registry.snapshot()); // Inactive retains the previous result.
      for (const observer of observers) observer.active(true);
    }
    const session = registry.observe("session-liveness", "/A", "session-2", "15s", () => now);
    session.start();
    const grouped = projectSchedulerRows(registry.snapshot(), "/A", true);
    expect(grouped.find(({ id }) => id === "session-liveness")?.activeCount).toBe(2);
    assertOrder(registry.snapshot()); // A conditional row becoming Running stays at the bottom.
    registry.retireWorkspace("/A");
    registry.observe("task-reconcile", "/B", "workspace", "2s", () => now);
    assertOrder(registry.snapshot());
    registry.observe("task-reconcile", "/A", "workspace", "2s", () => now);
    assertOrder(registry.snapshot());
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
