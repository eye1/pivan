import { describe, expect, it } from "vitest";
import {
  createObservationRegistry,
  guardJobObserver,
  projectSchedulerRows,
  SCHEDULER_JOBS,
  type JobObservation,
} from "../shared/schedulerObservations";

it("isolates observation failures from every part of job execution", () => {
  const unavailable = () => {
    throw new Error("observation unavailable");
  };
  const observer = guardJobObserver({
    start: unavailable,
    finish: unavailable,
    active: unavailable,
    dispose: unavailable,
  });
  const id = observer.start();
  expect(id).toBeNull();
  expect(() => observer.finish(id, "success")).not.toThrow();
  expect(() => observer.active(false)).not.toThrow();
  expect(() => observer.dispose()).not.toThrow();
});

describe("Background quiet-turn observations", () => {
  const project = (
    registry: ReturnType<typeof createObservationRegistry>,
    root: string | null = "/A",
    available = true,
  ) =>
    projectSchedulerRows(registry.snapshot(), root, available).find(
      ({ id }) => id === "session-liveness",
    )!;

  it("retains independent quiet-check failures with newer peer success", () => {
    const registry = createObservationRegistry();
    let now = 100;
    const failedJob = "session-liveness";
    const peer = "session-liveness";
    const failed = registry.observe(failedJob, "/A", "session-old", "cadence", () => now);
    failed.finish(failed.start(), "failure");
    now = 90;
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
    const old = () =>
      project(registry).instances.find(({ instance }) => instance === "session-old");
    expect(project(registry)).toMatchObject({
      activeCount: 3,
      running: [],
      latest: { attempt: { outcome: "success" } },
    });
    expect(old()?.latest?.outcome).toBe("failure");
    failed.start();
    expect(project(registry).running.map(({ instance }) => instance)).toEqual(["session-old"]);
    expect(old()).toMatchObject({ current: { outcome: null }, latest: { outcome: "failure" } });
    failed.finish(
      registry.snapshot().find((cell) => cell.instance === "session-old")!.current!.id,
      "failure",
    );
    failed.active(false);
    expect(project(registry)).toMatchObject({ activeCount: 2, running: [] });
    expect(old()).toMatchObject({ active: false, current: null, latest: { outcome: "failure" } });
    failed.active(true);
    failed.finish(failed.start(), "success");
    expect(old()?.latest?.outcome).toBe("success");
    expect(snapshot[0].latest?.outcome).toBe("failure");
  });

  it("keeps inactive/never-run/cancelled/unavailable distinct, pure and scoped through A→B→A", () => {
    const registry = createObservationRegistry();
    expect(project(registry)).toMatchObject({ activeCount: 0, running: [], instances: [] });
    const receipts = registry.observe("session-liveness", "/A", "a", "15s", () => 1);
    expect(project(registry).instances[0]).toMatchObject({ active: true, latest: null });
    receipts.finish(receipts.start(), "cancelled");
    const live = registry.observe("session-liveness", "/A", "b", "15s", () => 1);
    live.finish(live.start(), "unavailable");
    receipts.active(false);
    live.active(false);
    const original = registry.snapshot();
    const group = project(registry, "/A", false);
    expect(group.activeCount).toBe(0);
    expect(group.instances.map(({ instance, latest }) => [instance, latest?.outcome])).toEqual([
      ["a", "cancelled"],
      ["b", "unavailable"],
    ]);
    expect(registry.snapshot()).toEqual(original);
    registry.retireWorkspace("/A");
    const foreign = registry.observe("session-liveness", "/B", "foreign", "15s", () => 2);
    foreign.finish(foreign.start(), "failure");
    for (const root of [null, "/A", "/B", "/A"]) {
      const scoped = project(registry, root).instances;
      expect(
        scoped.map(({ workspaceRoot, instance, latest }) => [
          workspaceRoot,
          instance,
          latest?.outcome,
        ]),
      ).toEqual(
        root === "/B"
          ? [["/B", "foreign", "failure"]]
          : root === "/A"
            ? [
                ["/A", "a", "cancelled"],
                ["/A", "b", "unavailable"],
              ]
            : [],
      );
    }
  });
});

it("counts distinct workspace/session monitoring while preserving check attempts independently", () => {
  const registry = createObservationRegistry();
  const a = registry.observe("session-liveness", "/A", "first", "15s", () => 1);
  const b = registry.observe("session-liveness", "/A", "second", "15s", () => 1);
  a.start();
  b.start();
  const snapshot = registry.snapshot();
  const row = projectSchedulerRows(snapshot, "/A", true).find(
    ({ id }) => id === "session-liveness",
  )!;
  expect(row.activeCount).toBe(2);
  expect(row.running.map(({ instance }) => instance)).toEqual(["first", "second"]);
  expect(row.instances).toHaveLength(2);
  expect(snapshot).toEqual(registry.snapshot());
  expect(
    projectSchedulerRows(snapshot, null, true).find(({ id }) => id === "session-liveness")
      ?.instances,
  ).toEqual([]);
});

describe("scheduler execution facts", () => {
  it("preserves the ordered inventory, ownership and validation/cleanup cadences", () => {
    expect(SCHEDULER_JOBS.map(({ id, owner }) => [id, owner])).toEqual([
      ["local-check", "native"],
      ["git-background", "native"],
      ["remote-ci", "native"],
      ["retention", "native"],
      ["process-cleanup", "frontend"],
      ["storage-usage", "native"],
      ["heartbeat", "native"],
      ["memory", "frontend"],
      ["task-reconcile", "frontend"],
      ["session-liveness", "frontend"],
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
      "local-check",
      "git-background",
      "remote-ci",
      "retention",
      "process-cleanup",
      "storage-usage",
      "heartbeat",
      "memory",
      "task-reconcile",
      "session-liveness",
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
      assertOrder(registry.snapshot());
      for (const observer of observers) observer.dispose();
      assertOrder(registry.snapshot());
      for (const observer of observers) observer.active(true);
    }
    const session = registry.observe("session-liveness", "/A", "session-2", "15s", () => now);
    session.start();
    const grouped = projectSchedulerRows(registry.snapshot(), "/A", true);
    expect(grouped.find(({ id }) => id === "session-liveness")?.activeCount).toBe(2);
    assertOrder(registry.snapshot());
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
        "session-liveness",
        "/A",
        `session-${i}`,
        "15s",
        () => 100 - i,
      );
      observer.finish(observer.start(), "success");
      if (i < 7) observer.dispose();
    }
    expect(registry.snapshot()).toHaveLength(5);
    const row = projectSchedulerRows(registry.snapshot(), "/A", true).find(
      (row) => row.id === "session-liveness",
    )!;
    expect(row.activeCount).toBe(3);
    expect(row.latest?.instance).toBe("session-9");
    expect(
      projectSchedulerRows(registry.snapshot(), "/B", true).find(
        (row) => row.id === "session-liveness",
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
