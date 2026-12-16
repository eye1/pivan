import { describe, expect, it } from "vitest";
import {
  deriveKanbanVelocity,
  deriveTaskExecutionTimeDurationMs,
  describeVelocityBucket,
  formatExecutionTimeDuration,
} from "../features/kanban/model/kanbanVelocity";
import {
  makeEpicSummary,
  makeTaskSummary,
  makeWorkspaceSummary,
  makeKanbanMetadata as makeMetadata,
} from "./factories/index";
import { resolveLegacyImplementationStart } from "../features/kanban/model/kanbanImplementationTimestamp";

function makeKanbanMetadata(overrides: Parameters<typeof makeMetadata>[0] = {}) {
  return makeMetadata({ implementationStartedAt: overrides.transitions?.[0]?.at, ...overrides });
}

import migratedFixtures from "../../test-fixtures/migrated-execution-timing.json";
import completionFixture from "../../test-fixtures/completion-evidence.json";

import { coverageVariants, decodedCoverageMetadata } from "./factories/coverageMetadata";
import {
  parseKanbanJsonContent,
  stringifyKanbanMetadata,
} from "../features/kanban/model/kanbanJson";
import { updateKanbanPlanningSessionCostContent } from "../features/kanban/model/kanbanMetadataWriter";

const HOUR_MS = 60 * 60 * 1000;

describe("backend completion-evidence fixture reaches Daily/Weekly analytics", () => {
  it.each(["daily", "weekly"] as const)("keeps %s accounting stable after maintenance", (mode) => {
    const tasks = completionFixture.cases.map((row) =>
      makeTaskSummary({
        id: row.id,
        statusText: row.status,
        completedAt: row.completedAt,
        kanban: makeMetadata({ implementationStartedAt: row.start }),
      }),
    );
    const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] });
    const now = new Date("2026-10-28T20:00:00Z");
    const before = deriveKanbanVelocity(workspace, mode, now);
    expect(before.grandTotal).toBe(4);
    expect(before.unbucketedDoneCount).toBe(2);
    expect(before.executionTime).toMatchObject({ includedCount: 2, excludedCount: 2 });
    const oct28 = before.buckets.find((bucket) => bucket.key === "2026-10-28");
    if (mode === "daily") expect(oct28?.total).toBe(0);
    expect(deriveTaskExecutionTimeDurationMs(tasks[3], now)).toBe(1500 * 60_000);
    for (const task of tasks) task.terminalAt = "2026-10-28T19:00:00";
    expect(deriveKanbanVelocity(workspace, mode, now)).toEqual(before);
    expect(deriveKanbanVelocity(workspace, mode, now, 1).period.offset).toBe(0);
    expect(deriveKanbanVelocity(workspace, mode, now).grandTotal).toBe(4);
    for (const bucket of before.buckets)
      expect(bucket.executionTime.includedCount + bucket.executionTime.excludedCount).toBe(
        bucket.total,
      );
  });

  it.each(["daily", "weekly"] as const)(
    "preserves %s zero/valid/excluded starts and five-sample floor",
    (mode) => {
      const completedAt = "2026-10-09T11:00:00+00:00";
      const starts = [
        completedAt,
        "2026-10-09T10:00:00Z",
        "2026-10-09T11:00:00+01:00",
        "2026-10-09T09:00:00Z",
        "2026-10-09T08:00:00Z",
        null,
        "invalid",
        "2026-10-09",
        "2026-10-09T10:00:00",
        "2026-10-09T12:00:00Z",
      ];
      const tasks = starts.map((start) =>
        makeTaskSummary({
          statusText: "✅ Done",
          completedAt,
          kanban: makeMetadata({ implementationStartedAt: start }),
        }),
      );
      const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] });
      const now = new Date("2026-10-28T20:00:00Z");
      const before = deriveKanbanVelocity(workspace, mode, now);
      expect(before.grandTotal).toBe(10);
      expect(before.executionTime).toEqual({
        includedCount: 5,
        excludedCount: 5,
        medianMs: HOUR_MS,
      });
      const bucket = before.buckets.find((bucket) => bucket.total === 10)!;
      expect(describeVelocityBucket(bucket)).toContain(
        mode === "daily"
          ? "rolling median execution time (this day and the six before) 60 min"
          : "median execution time 60 min",
      );
      expect(deriveTaskExecutionTimeDurationMs(tasks[0], now)).toBe(0);
      for (const task of tasks) task.terminalAt = "2026-10-28T19:00:00";
      expect(deriveKanbanVelocity(workspace, mode, now)).toEqual(before);
    },
  );
});

describe("Monthly calendar analytics", () => {
  const done = (completedAt: string | null, minutes: number | null = null) =>
    makeTaskSummary({
      statusText: "✅ Done",
      completedAt,
      kanban: makeMetadata({
        implementationStartedAt:
          completedAt && minutes !== null
            ? new Date(new Date(completedAt).getTime() - minutes * 60_000).toISOString()
            : null,
      }),
    });
  const workspaceWith = (tasks: ReturnType<typeof done>[]) =>
    makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] });

  it.each(["UTC", "America/New_York", "Europe/Warsaw"])(
    "uses local month boundaries through leap years, month ends and DST in %s",
    (zone) => {
      const previousZone = process.env.TZ;
      process.env.TZ = zone;
      try {
        const now = new Date(2024, 2, 31, 12);
        const workspace = workspaceWith([
          done(new Date(2024, 1, 29, 23, 59).toISOString(), 60),
          done(new Date(2024, 2, 1, 0, 0).toISOString(), 120),
          done(new Date(2024, 2, 10, 3, 30).toISOString(), 180),
          done(new Date(2024, 2, 31, 13).toISOString()),
        ]);
        const model = deriveKanbanVelocity(workspace, "monthly", now);
        expect(model.period).toMatchObject({ startKey: "2023-04-01", endKey: "2024-03-31" });
        expect(model.buckets).toHaveLength(12);
        const february = model.buckets[10];
        expect(february.key).toBe("2024-02-01");
        expect(february.detailLabel).toMatch(/February 1, 2024 through February 29, 2024/);
        expect(february.total).toBe(1);
        expect(model.buckets[11].total).toBe(2);
        expect(model.buckets[11].label).toBe("Mar 2024");
        expect(model.grandTotal).toBe(3);
        expect(model.buckets.every((bucket) => bucket.rollingExecutionTime === undefined)).toBe(
          true,
        );
        const january = deriveKanbanVelocity(null, "monthly", new Date(2025, 0, 31));
        expect(january.period.startKey).toBe("2024-02-01");
        expect(january.buckets[0].detailLabel).toContain("February 29, 2024");
      } finally {
        if (previousZone === undefined) delete process.env.TZ;
        else process.env.TZ = previousZone;
      }
    },
  );

  it("keeps adjacent yearly windows complete, includes oldest excluded history and clamps gaps", () => {
    const now = new Date(2026, 10, 26, 12);
    const workspace = workspaceWith([
      done("2025-12-01T00:00:00", 60),
      done("2025-11-30T23:59:59", 120),
      done("2022-11-30T23:59:59"),
      done(null),
      done("2026-11-26T13:00:00"),
      makeTaskSummary({ statusText: "❌ Cancelled", completedAt: "2000-01-01T12:00:00" }),
    ]);
    const snapshot = JSON.stringify(workspace);
    const current = deriveKanbanVelocity(workspace, "monthly", now);
    expect(current.period).toMatchObject({
      startKey: "2025-12-01",
      endKey: "2026-11-30",
      offset: 0,
      maxOffset: 4,
    });
    expect(current.buckets.map((bucket) => bucket.key)).toEqual([
      "2025-12-01",
      "2026-01-01",
      "2026-02-01",
      "2026-03-01",
      "2026-04-01",
      "2026-05-01",
      "2026-06-01",
      "2026-07-01",
      "2026-08-01",
      "2026-09-01",
      "2026-10-01",
      "2026-11-01",
    ]);
    expect(current.grandTotal).toBe(1);
    expect(current.unbucketedDoneCount).toBe(1);
    const previous = deriveKanbanVelocity(workspace, "monthly", now, 1);
    expect(previous.period).toMatchObject({ startKey: "2024-12-01", endKey: "2025-11-30" });
    expect(previous.grandTotal).toBe(1);
    expect(deriveKanbanVelocity(workspace, "monthly", now, 2).grandTotal).toBe(0);
    const oldest = deriveKanbanVelocity(workspace, "monthly", now, 999);
    expect(oldest.period).toMatchObject({
      offset: 4,
      startKey: "2021-12-01",
      endKey: "2022-11-30",
    });
    expect(oldest.buckets).toHaveLength(12);
    expect(oldest.executionTime).toMatchObject({ includedCount: 0, excludedCount: 1 });
    expect(deriveKanbanVelocity(workspace, "monthly", now, -1).period.offset).toBe(0);
    expect(deriveKanbanVelocity(workspace, "monthly", now, NaN).period.offset).toBe(0);
    expect(deriveKanbanVelocity(null, "monthly", now, 1).period.maxOffset).toBe(0);
    expect(JSON.stringify(workspace)).toBe(snapshot);
  });

  it("pools valid task durations across epics and preserves bars for invalid starts", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({ id: "E0002", tasks: [done("2026-10-15T12:00:00", 10)] }),
        makeEpicSummary({
          id: "E0001",
          tasks: [
            ...[100, 200, 300, 400, 500].map((minutes) => done("2026-11-15T12:00:00", minutes)),
            ...[null, "invalid", "2026-11-16T12:00:00Z"].map((start) =>
              makeTaskSummary({
                statusText: "✅ Done",
                completedAt: "2026-11-15T12:00:00Z",
                kanban: makeMetadata({ implementationStartedAt: start }),
              }),
            ),
          ],
        }),
      ],
    });
    const model = deriveKanbanVelocity(workspace, "monthly", new Date(2026, 10, 26));
    expect(model.grandTotal).toBe(9);
    expect(model.executionTime).toEqual({
      includedCount: 6,
      excludedCount: 3,
      medianMs: 250 * 60_000,
    });
    expect(model.legend.map((entry) => entry.epicId)).toEqual(["E0002", "E0001"]);
    expect(model.buckets[11].executionTime.medianMs).toBe(300 * 60_000);
    for (const bucket of model.buckets)
      expect(bucket.executionTime.includedCount + bucket.executionTime.excludedCount).toBe(
        bucket.total,
      );
  });
});

describe("terminal age evidence stays independent of completion metrics", () => {
  it("does not count cancellations or change Done velocity and execution durations", () => {
    const done = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: "2026-10-08T12:00:00Z",
      kanban: makeMetadata({ implementationStartedAt: "2026-10-08T11:00:00Z" }),
    });
    const tasks = [done, makeTaskSummary({ statusText: "❌ Cancelled", completedAt: null })];
    const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] });
    const now = new Date("2026-10-08T18:00:00Z");
    const before = deriveKanbanVelocity(workspace, "daily", now);
    for (const task of tasks) task.terminalAt = "2026-10-08T17:00:00Z";
    expect(deriveKanbanVelocity(workspace, "daily", now)).toEqual(before);
    expect(before.grandTotal).toBe(1);
    expect(before.executionTime).toMatchObject({ includedCount: 1, medianMs: HOUR_MS });
    expect(deriveTaskExecutionTimeDurationMs(done, now)).toBe(HOUR_MS);
    done.completedAt = null;
    expect(deriveKanbanVelocity(workspace, "daily", now).grandTotal).toBe(0);
  });
});

describe("decoded coverage preserves Velocity eligibility and accounting", () => {
  it.each(["daily", "weekly"] as const)(
    "keeps paired %s projections identical through updates",
    (mode) => {
      const now = new Date("2026-10-08T18:00:00Z");
      const projections = coverageVariants.map((variant) => {
        const tasks = [
          ...["2026-10-08T11:00:00Z", "2026-10-08T13:00:00+02:00"].map((start) =>
            makeTaskSummary({
              statusText: "✅ Done",
              completedAt: "2026-10-08T12:00:00Z",
              kanban: decodedCoverageMetadata({ implementationStartedAt: start }, variant),
            }),
          ),
          makeTaskSummary({
            statusText: "✅ Done",
            completedAt: "2026-10-04T23:30:00Z",
            kanban: decodedCoverageMetadata(
              { implementationStartedAt: "2026-10-05T00:30:00+02:00" },
              variant,
            ),
          }),
          ...[null, "2026-10-08T14:00:00Z"].map((start) =>
            makeTaskSummary({
              statusText: "✅ Done",
              completedAt: "2026-10-08T12:00:00Z",
              kanban: decodedCoverageMetadata({ implementationStartedAt: start }, variant),
            }),
          ),
          makeTaskSummary({
            statusText: "✅ Done",
            completedAt: "2026-10-08T12:00:00Z",
            kanban: null,
          }),
          makeTaskSummary({
            statusText: "✅ Done",
            completedAt: "2026-10-08T12:00:00Z",
            kanban: { ...decodedCoverageMetadata({}, variant), implementationStartedAt: "invalid" },
          }),
          makeTaskSummary({
            statusText: "🟡 In progress",
            completedAt: "2026-10-08T12:00:00Z",
            kanban: decodedCoverageMetadata({}, variant),
          }),
          makeTaskSummary({
            statusText: "✅ Done",
            completedAt: "2026-10-09T12:00:00Z",
            kanban: decodedCoverageMetadata({}, variant),
          }),
        ];
        const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] });
        const before = JSON.stringify(workspace);
        const model = deriveKanbanVelocity(workspace, mode, now);
        expect(model.grandTotal).toBe(7);
        expect(model.executionTime).toMatchObject({
          includedCount: 3,
          excludedCount: 4,
          medianMs: HOUR_MS,
        });
        for (const bucket of model.buckets)
          expect(bucket.executionTime.includedCount + bucket.executionTime.excludedCount).toBe(
            bucket.total,
          );
        expect(deriveTaskExecutionTimeDurationMs(tasks[0], now)).toBe(HOUR_MS);
        expect(deriveTaskExecutionTimeDurationMs(tasks[1], now)).toBe(HOUR_MS);
        expect(JSON.stringify(workspace)).toBe(before);
        for (const task of tasks.slice(0, 5)) {
          const original = task.kanban!;
          const updated = updateKanbanPlanningSessionCostContent({
            existingKanbanContent: stringifyKanbanMetadata(original),
            cost: 2,
            timestamp: "2026-10-08T15:00:00Z",
          });
          task.kanban = parseKanbanJsonContent(updated!);
          expect(task.kanban?.remoteCi).toEqual(original.remoteCi);
          expect(task.kanban?.implementationStartedAt).toEqual(original.implementationStartedAt);
        }
        expect(deriveKanbanVelocity(workspace, mode, now)).toEqual(model);
        return model;
      });
      expect(projections[1]).toEqual(projections[0]);
      expect(projections[2]).toEqual(projections[0]);
    },
  );

  it.each(coverageVariants.flatMap((variant) => [4, 5].map((count) => ({ variant, count }))))(
    "accounts for $variant coverage with $count eligible tickets at the display floor",
    ({ count, variant }) => {
      const completedAt = new Date(2026, 6, 21, 10).toISOString();
      const startedAt = new Date(2026, 6, 21, 9).toISOString().replace(".000Z", "Z");
      const datedTask = (implementationStartedAt: string | null) =>
        makeTaskSummary({
          statusText: "✅ Done",
          completedAt,
          kanban: decodedCoverageMetadata({ implementationStartedAt }, variant),
        });
      const tasks = [
        ...Array.from({ length: count }, () => datedTask(startedAt)),
        datedTask(null),
        makeTaskSummary({ statusText: "✅ Done", completedAt: "2025-01-01T12:00:00" }),
      ];
      const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] });
      const before = JSON.stringify(workspace);
      const now = new Date(2026, 6, 21, 12);
      const timing = { medianMs: HOUR_MS, includedCount: count, excludedCount: 1 };
      for (const mode of ["daily", "weekly"] as const) {
        const model = deriveKanbanVelocity(workspace, mode, now);
        expect(model.grandTotal).toBe(count + 1);
        expect(model.executionTime).toEqual(timing);
        const bucket = model.buckets.at(-1)!;
        expect(bucket.total).toBe(count + 1);
        const detail = describeVelocityBucket(bucket);
        if (mode === "daily") {
          expect(bucket.rollingExecutionTime).toEqual(timing);
          expect(detail).toContain(
            `rolling median execution time (this day and the six before) 60 min (${count} tickets, 1 excluded)`,
          );
        } else {
          expect(detail).toContain(
            count === 5
              ? "median execution time 60 min (5 tickets, 1 ticket excluded)"
              : "fewer than 5 tickets (4 tickets, 1 ticket excluded)",
          );
        }
        expect(deriveKanbanVelocity(workspace, mode, now, 1).grandTotal).toBe(0);
      }
      expect(JSON.stringify(workspace)).toBe(before);
    },
  );
});
const DAY_MS = 24 * HOUR_MS;

function executionStats(
  transitions: NonNullable<ReturnType<typeof makeTaskSummary>["kanban"]>["transitions"],
  completedAt = "2026-07-21T12:00:00Z",
  evidence: "readable" | "rejected" = "readable",
) {
  const resolveStart = () => resolveLegacyImplementationStart(transitions, Date.parse(completedAt));
  let implementationStartedAt: string | null = null;
  if (evidence === "rejected") {
    expect(resolveStart).toThrow("Invalid or contradictory legacy implementation-start evidence");
  } else {
    implementationStartedAt = resolveStart();
  }
  const model = deriveKanbanVelocity(
    makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [
            makeTaskSummary({
              statusText: "✅ Done",
              createdDate: "2025-01-01T00:00:00Z",
              completedAt,
              kanban: makeKanbanMetadata({ transitions, implementationStartedAt }),
            }),
          ],
        }),
      ],
    }),
    "daily",
    new Date(Date.parse(completedAt) + 6 * HOUR_MS),
  );
  expect(model.grandTotal).toBe(1);
  return model.executionTime;
}

const entry = (at: string | null) => ({
  at,
  fromLane: "Intake" as const,
  toLane: "Coding" as const,
  reason: null,
});

describe("individual task execution time", () => {
  const now = new Date("2026-07-22T00:00:00Z");
  const completedTask = () =>
    makeTaskSummary({
      statusText: "✅ Done",
      completedAt: "2026-07-21T12:00:00Z",
      kanban: makeMetadata({ implementationStartedAt: "2026-07-21T10:00:00Z" }),
    });

  it.each(["🟡 Not started", "🟡 In progress", "🔴 Blocked", "❌ Cancelled", null])(
    "leaves %s unavailable despite stale completion and succeeded run",
    (statusText) => {
      const task = completedTask();
      task.statusText = statusText;
      task.kanban!.scheduler = { ...task.kanban!.scheduler!, runState: "succeeded" };
      expect(deriveTaskExecutionTimeDurationMs(task, now)).toBeNull();
    },
  );

  it.each([null, "", "invalid", "2026-07-23T12:00:00Z", "2026-07-21T09:00:00Z"])(
    "rejects unavailable, future or inverted completion %s",
    (completedAt) => {
      expect(
        deriveTaskExecutionTimeDurationMs({ ...completedTask(), completedAt }, now),
      ).toBeNull();
    },
  );

  it.each([null, "invalid", "2026-07-21", "2026-07-21T10:00:00"])(
    "never reconstructs unavailable/invalid start %s from transitions",
    (implementationStartedAt) => {
      const task = completedTask();
      task.kanban = makeMetadata({
        implementationStartedAt,
        transitions: [entry("2026-07-21T10:00:00Z")],
      });
      expect(deriveTaskExecutionTimeDurationMs(task, now)).toBeNull();
    },
  );

  it("requires Kanban timing and a valid reference clock", () => {
    expect(deriveTaskExecutionTimeDurationMs({ ...completedTask(), kanban: null }, now)).toBeNull();
    expect(deriveTaskExecutionTimeDurationMs(completedTask(), new Date("invalid"))).toBeNull();
  });

  it.each([
    ["2026-07-21T12:00:00Z", "2026-07-21T12:00:00Z", "0 min"],
    ["2026-07-21T11:58:30Z", "2026-07-21T12:00:00Z", "2 min"],
    ["2026-03-29T01:30:00+01:00", "2026-03-29T03:30:00+02:00", "60 min"],
    ["2026-07-01T12:00:00Z", "2026-07-21T12:00:00Z", "28800 min"],
  ])("matches Velocity without its sample floor: %s → %s", (start, completedAt, expected) => {
    const task = completedTask();
    task.completedAt = completedAt;
    task.kanban!.implementationStartedAt = start;
    task.kanban!.transitions = [entry(completedAt)];
    const before = JSON.stringify(task);
    const reference = new Date(completedAt);
    const duration = deriveTaskExecutionTimeDurationMs(task, reference);
    const velocity = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] }),
      "daily",
      reference,
    );
    expect(duration).toBe(velocity.executionTime.medianMs);
    expect(velocity.executionTime.includedCount).toBe(1);
    expect(formatExecutionTimeDuration(duration)).toBe(expected);
    expect(JSON.stringify(task)).toBe(before);
  });
});

describe("migrated ordinary-v1 execution timing", () => {
  const now = new Date("2026-10-06T18:00:00Z");
  const tasks = migratedFixtures.map((fixture) =>
    makeTaskSummary({
      statusText: "✅ Done",
      completedAt: fixture.completedAt,
      kanban: makeMetadata({ implementationStartedAt: fixture.implementationStartedAt }),
    }),
  );

  it("matches shared native projections and v1 per-task durations without mutation", () => {
    const before = JSON.stringify(tasks);
    tasks.forEach((task, index) => {
      const expected = migratedFixtures[index].transitions.length
        ? migratedFixtures[index].durationMs
        : Date.parse(task.completedAt!) - Date.parse(task.kanban!.implementationStartedAt!);
      expect(deriveTaskExecutionTimeDurationMs(task, now)).toBe(expected);
    });
    expect(JSON.stringify(tasks)).toBe(before);
  });

  it.each(["daily", "weekly"] as const)(
    "includes migrated samples and exclusions in %s and prior periods",
    (mode) => {
      const valid = [...tasks.slice(0, 2), ...tasks.slice(0, 2), tasks[1]];
      const workspace = makeWorkspaceSummary({
        epics: [makeEpicSummary({ tasks: [...valid, tasks[2]] })],
      });
      const before = JSON.stringify(workspace);
      const model = deriveKanbanVelocity(workspace, mode, now);
      expect(model.grandTotal).toBe(6);
      expect(model.executionTime).toEqual({
        includedCount: 5,
        excludedCount: 1,
        medianMs: 4732000,
      });
      expect(
        model.buckets.reduce((sum, bucket) => sum + bucket.executionTime.includedCount, 0),
      ).toBe(5);
      expect(
        model.buckets.reduce((sum, bucket) => sum + bucket.executionTime.excludedCount, 0),
      ).toBe(1);
      expect(deriveKanbanVelocity(workspace, mode, now, 1).period.offset).toBe(0);
      const futureReference = new Date(now.getTime() + (mode === "daily" ? 30 : 84) * DAY_MS);
      expect(deriveKanbanVelocity(workspace, mode, futureReference, 1).executionTime).toEqual(
        model.executionTime,
      );
      expect(JSON.stringify(workspace)).toBe(before);
    },
  );

  it.each([
    null,
    "invalid",
    "2026-10-02",
    "2026-10-02T10:00:00",
    "2026-02-30T10:00:00Z",
    "2026-10-03T10:00:00Z",
  ])("excludes historical start %s instead of recovering from executable transitions", (start) => {
    const task = {
      ...tasks[1],
      kanban: makeMetadata({
        implementationStartedAt: start,
        transitions: [entry("2026-10-02T10:00:00Z")],
      }),
    };
    expect(deriveTaskExecutionTimeDurationMs(task, now)).toBeNull();
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] }),
      "daily",
      now,
    );
    expect(model.grandTotal).toBe(1);
    expect(model.executionTime).toEqual({ includedCount: 0, excludedCount: 1, medianMs: null });
  });

  it("retains completed/future/clock guards and genuine zero duration", () => {
    expect(
      deriveTaskExecutionTimeDurationMs({ ...tasks[1], statusText: "🟡 In progress" }, now),
    ).toBeNull();
    expect(deriveTaskExecutionTimeDurationMs(tasks[1], new Date("invalid"))).toBeNull();
    expect(
      deriveTaskExecutionTimeDurationMs(tasks[1], new Date("2026-10-01T00:00:00Z")),
    ).toBeNull();
    expect(deriveTaskExecutionTimeDurationMs({ ...tasks[1], completedAt: null }, now)).toBeNull();
    expect(
      deriveTaskExecutionTimeDurationMs(
        { ...tasks[1], completedAt: tasks[1].kanban!.implementationStartedAt },
        now,
      ),
    ).toBe(0);
  });
});

describe("legacy start resolution before canonical-field persistence", () => {
  it("recovers historical lane entries without mutation and retains the earliest instant across retries, ordering and waits", () => {
    const transitions = [
      entry("2026-07-21T11:30:00Z"),
      { ...entry("2026-07-21T12:00:00+02:00"), fromLane: "QA" as const },
      entry("2026-07-21T10:00:00Z"),
      {
        at: "2026-07-21T11:00:00Z",
        fromLane: "Coding" as const,
        toLane: "QA" as const,
        reason: "review wait",
      },
    ];
    const before = JSON.stringify(transitions);
    expect(executionStats(transitions)).toEqual({
      medianMs: 2 * HOUR_MS,
      includedCount: 1,
      excludedCount: 0,
    });
    expect(JSON.stringify(transitions)).toBe(before);
  });

  it.each(["implementation", "coding"])(
    "uses explicit %s markers even from a default same lane",
    (phase) => {
      expect(
        executionStats([{ ...entry("2026-07-21T12:00:00Z"), fromLane: "Coding", phase }]),
      ).toEqual({ medianMs: 0, includedCount: 1, excludedCount: 0 });
    },
  );

  it.each([
    null,
    "bad",
    "2026-07-21",
    "2026-07-21T10:00:00",
    "2026-02-30T10:00:00Z",
    "2026-07-21T24:00:00Z",
    "2026-07-21T10:00:00+24:00",
  ])("does not hide malformed/ambiguous original evidence %s behind a later entry", (at) => {
    expect(
      executionStats([entry(at), entry("2026-07-21T11:00:00Z")], undefined, "rejected"),
    ).toEqual({
      medianMs: null,
      includedCount: 0,
      excludedCount: 1,
    });
  });

  it("rejects missing, readiness-only, contradictory and inverted evidence", () => {
    const noStart = [[], [{ ...entry("2026-07-21T10:00:00Z"), fromLane: "Coding" as const }]];
    for (const history of noStart) {
      expect(executionStats(history)).toEqual({
        medianMs: null,
        includedCount: 0,
        excludedCount: 1,
      });
    }
    for (const history of [
      [{ ...entry("2026-07-21T10:00:00Z"), phase: "planning" }],
      [{ ...entry("2026-07-21T10:00:00Z"), phase: "implementation", toLane: "QA" as const }],
      [entry("2026-07-21T13:00:00Z")],
      [entry("2026-07-21T10:00:00Z"), entry("2026-07-21T13:00:00Z")],
    ]) {
      expect(executionStats(history, undefined, "rejected")).toEqual({
        medianMs: null,
        includedCount: 0,
        excludedCount: 1,
      });
    }
  });

  it("ignores default Coding and creation when no real entry exists", () => {
    const task = makeTaskSummary({
      statusText: "✅ Done",
      createdDate: "2026-07-21T09:00:00Z",
      completedAt: "2026-07-21T12:00:00Z",
      kanban: makeKanbanMetadata(),
    });
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] }),
      "daily",
      new Date("2026-07-21T18:00:00Z"),
    );
    expect(model.executionTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 1 });
  });

  it("measures elapsed instants across DST offsets rather than wall-clock labels", () => {
    expect(
      executionStats([entry("2026-03-08T01:30:00-05:00")], "2026-03-08T04:00:00-04:00").medianMs,
    ).toBe(1.5 * HOUR_MS);
  });
});

describe("deriveKanbanVelocity", () => {
  it.each(["daily", "weekly"] as const)(
    "bounds %s by eligible history across epics, including excluded timing",
    (mode) => {
      const now = new Date(2026, 6, 21, 12);
      const old = makeTaskSummary({
        statusText: "✅ Done",
        completedAt: "2025-01-01T12:00:00",
        kanban: null,
      });
      const workspace = makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            id: "E0001",
            tasks: [
              makeTaskSummary({ statusText: "🟡 In progress", completedAt: "2020-01-01T12:00:00" }),
              makeTaskSummary({ statusText: "✅ Done", completedAt: "2030-01-01T12:00:00" }),
            ],
          }),
          makeEpicSummary({ id: "E0002", tasks: [old] }),
        ],
      });
      const snapshot = JSON.stringify(workspace);
      const current = deriveKanbanVelocity(workspace, mode, now);
      expect(current.period.maxOffset).toBeGreaterThan(1);
      const oldest = deriveKanbanVelocity(workspace, mode, now, Number.MAX_VALUE);
      expect(oldest.period.offset).toBe(current.period.maxOffset);
      expect(oldest.grandTotal).toBe(1);
      expect(oldest.executionTime.excludedCount).toBe(1);
      expect(deriveKanbanVelocity(workspace, mode, now, 1).grandTotal).toBe(0);
      expect(JSON.stringify(workspace)).toBe(snapshot);
    },
  );

  it.each([
    ["daily", "2026-06-22T12:00:00", 0],
    ["daily", "2026-06-21T12:00:00", 1],
    ["weekly", "2026-05-04T12:00:00", 0],
    ["weekly", "2026-05-03T12:00:00", 1],
  ] as const)("places %s boundary date %s in window %i", (mode, date, expected) => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({ tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: date })] }),
      ],
    });
    expect(
      deriveKanbanVelocity(workspace, mode, new Date(2026, 6, 21, 12), 100).period.offset,
    ).toBe(expected);
  });

  it("reaches an early four-digit year without the Date constructor's 1900 offset", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "0099-01-01T12:00:00" })],
        }),
      ],
    });
    const model = deriveKanbanVelocity(
      workspace,
      "daily",
      new Date(2026, 6, 21, 12),
      Number.MAX_VALUE,
    );
    expect(model.grandTotal).toBe(1);
    expect(model.buckets.some((bucket) => bucket.key === "0099-01-01")).toBe(true);
  });

  it("reaches valid history beyond the old 1000-window guard", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "1900-01-01T12:00:00" })],
        }),
      ],
    });
    const model = deriveKanbanVelocity(
      workspace,
      "daily",
      new Date(2026, 6, 21, 12),
      Number.MAX_VALUE,
    );
    expect(model.period.offset).toBeGreaterThan(1000);
    expect(model.grandTotal).toBe(1);
  });

  it.each([
    ["daily", "2026-01-07", "2025-12-09", "2025-12-08", "2025-11-09"],
    ["weekly", "2026-01-11", "2025-10-20", "2025-10-19", "2025-07-28"],
  ] as const)(
    "derives adjacent complete %s windows across years",
    (mode, end, start, previousEnd, previousStart) => {
      const now = new Date(2026, 0, 7, 12);
      const workspace = makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2025-01-01T12:00:00" })],
          }),
        ],
      });
      const current = deriveKanbanVelocity(workspace, mode, now);
      const previous = deriveKanbanVelocity(workspace, mode, now, 1);
      expect(current.period).toMatchObject({ offset: 0, startKey: start, endKey: end });
      expect(previous.period).toMatchObject({
        offset: 1,
        startKey: previousStart,
        endKey: previousEnd,
      });
      expect(previous.grandTotal).toBe(0);
      expect(previous.executionTime).toEqual({
        medianMs: null,
        includedCount: 0,
        excludedCount: 0,
      });
      expect(
        new Set([...current.buckets, ...previous.buckets].map((bucket) => bucket.key)).size,
      ).toBe(current.buckets.length * 2);
    },
  );

  it("scopes all metrics to an older full window without a time-of-day cutoff or writes", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [
            makeTaskSummary({
              id: "current",
              statusText: "✅ Done",
              completedAt: "2026-07-21T10:00:00",
            }),
            makeTaskSummary({
              id: "previous",
              statusText: "✅ Done",
              completedAt: "2026-06-21T23:59:59",
              kanban: makeMetadata({ implementationStartedAt: "2026-06-21T22:59:59+02:00" }),
            }),
            makeTaskSummary({
              id: "excluded",
              statusText: "✅ Done",
              completedAt: "2026-06-20T10:00:00",
              kanban: makeMetadata({ implementationStartedAt: "invalid" }),
            }),
            makeTaskSummary({
              id: "too-old",
              statusText: "✅ Done",
              completedAt: "2026-05-22T23:59:59",
            }),
            makeTaskSummary({
              id: "future",
              statusText: "✅ Done",
              completedAt: "2026-07-21T23:59:59",
            }),
          ],
        }),
      ],
    });
    const snapshot = JSON.stringify(workspace);
    const now = new Date(2026, 6, 21, 12);
    const previous = deriveKanbanVelocity(workspace, "daily", now, 1);
    expect(previous.period).toMatchObject({ startKey: "2026-05-23", endKey: "2026-06-21" });
    expect(previous.grandTotal).toBe(2);
    expect(previous.legend[0].total).toBe(2);
    expect(previous.executionTime).toMatchObject({ includedCount: 1, excludedCount: 1 });
    expect(previous.buckets[previous.buckets.length - 1]?.total).toBe(1);
    expect(deriveKanbanVelocity(workspace, "daily", now).grandTotal).toBe(1);
    expect(JSON.stringify(workspace)).toBe(snapshot);
  });

  it("includes the full previous Sunday and scopes weekly metrics to its window", () => {
    const tasks = [
      ["2026-05-03T23:59:59", "2026-05-02T10:00:00Z"],
      ["2026-02-09T00:00:00", "invalid"],
      ["2026-02-08T23:59:59", "2026-02-07T10:00:00Z"],
      ["2026-05-04T00:00:00", "2026-05-03T10:00:00Z"],
    ].map(([completedAt, implementationStartedAt], index) =>
      makeTaskSummary({
        id: `weekly-${index}`,
        statusText: "✅ Done",
        completedAt,
        kanban: makeMetadata({ implementationStartedAt }),
      }),
    );
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks })] }),
      "weekly",
      new Date(2026, 6, 21, 12),
      1,
    );
    expect(model.period).toMatchObject({ startKey: "2026-02-09", endKey: "2026-05-03" });
    expect(model.grandTotal).toBe(2);
    expect(model.executionTime).toMatchObject({ includedCount: 1, excludedCount: 1 });
    expect(model.legend[0].total).toBe(2);
  });

  it.each([NaN, Infinity, -Infinity, -1, 0, 1.9, Number.MAX_VALUE])(
    "bounds offset %s",
    (offset) => {
      const model = deriveKanbanVelocity(null, "daily", new Date(2026, 6, 21), offset);
      expect(model.period.offset).toBe(0);
      expect(model.buckets).toHaveLength(30);
      expect(model.period.detailLabel).not.toContain("Invalid");
    },
  );

  it.each([new Date(2024, 2, 15, 12), new Date(2024, 10, 15, 12)])(
    "preserves leap/DST calendar keys near %s",
    (now) => {
      const workspace = makeWorkspaceSummary({
        epics: [
          makeEpicSummary({
            tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2023-01-01T12:00:00" })],
          }),
        ],
      });
      const current = deriveKanbanVelocity(workspace, "daily", now);
      const prior = deriveKanbanVelocity(workspace, "daily", now, 1);
      const boundary = new Date(`${current.period.startKey}T12:00:00`);
      boundary.setDate(boundary.getDate() - 1);
      expect(prior.period.endKey).toBe(
        `${boundary.getFullYear()}-${String(boundary.getMonth() + 1).padStart(2, "0")}-${String(boundary.getDate()).padStart(2, "0")}`,
      );
      expect(new Set([...current.buckets, ...prior.buckets].map((bucket) => bucket.key)).size).toBe(
        60,
      );
      if (now.getMonth() === 2)
        expect(current.buckets.some((bucket) => bucket.key === "2024-02-29")).toBe(true);
    },
  );
  it("uses only the persisted field, never transitions, task creation or scheduler age", () => {
    const kanban = makeMetadata({ transitions: [entry("2026-07-21T09:00:00Z")] });
    const task = makeTaskSummary({
      statusText: "✅ Done",
      createdDate: "2026-07-21T08:00:00Z",
      completedAt: "2026-07-21T12:00:00Z",
      kanban,
    });
    const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] });
    const now = new Date("2026-07-21T18:00:00Z");
    expect(deriveKanbanVelocity(workspace, "daily", now).executionTime).toEqual({
      medianMs: null,
      includedCount: 0,
      excludedCount: 1,
    });
    kanban.implementationStartedAt = "2026-07-21T11:00:00Z";
    expect(deriveKanbanVelocity(workspace, "daily", now).executionTime.medianMs).toBe(HOUR_MS);
    kanban.transitions = [entry("bad")];
    expect(deriveKanbanVelocity(workspace, "daily", now).executionTime.medianMs).toBe(HOUR_MS);
  });

  it("builds exactly 30 local daily buckets with zero filling, epic totals, slug detail, and execution-time stats", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          slug: "repohub-gui",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-19T10:00:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-20T10:00:00Z",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-20T00:00:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-20T12:00:00Z",
            }),
          ],
        }),
        makeEpicSummary({
          id: "E0001",
          slug: "harness-improvements",
          tasks: [
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-20T09:30:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-21T09:30:00Z",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 15, 0));

    expect(model.buckets).toHaveLength(30);
    expect(model.buckets[0].key).toBe("2026-06-22");
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-07-21");
    expect(model.buckets.filter((bucket) => bucket.total === 0).length).toBeGreaterThan(20);
    expect(model.grandTotal).toBe(3);
    expect(model.executionTime).toEqual({ medianMs: DAY_MS, includedCount: 3, excludedCount: 0 });
    expect(
      model.legend.map((entry) => [
        entry.epicId,
        entry.epicLabel,
        entry.epicSlug,
        entry.epicDetailLabel,
        entry.total,
      ]),
    ).toEqual([
      ["E0007", "E0007", "repohub-gui", "E0007 — repohub-gui", 2],
      ["E0001", "E0001", "harness-improvements", "E0001 — harness-improvements", 1],
    ]);
    expect(model.buckets.find((bucket) => bucket.key === "2026-07-20")?.segments).toEqual([
      {
        epicId: "E0007",
        epicLabel: "E0007",
        epicSlug: "repohub-gui",
        epicDetailLabel: "E0007 — repohub-gui",
        count: 2,
        color: "#7c3aed",
      },
    ]);
    expect(model.buckets.find((bucket) => bucket.key === "2026-07-20")?.executionTime).toEqual({
      medianMs: 18 * HOUR_MS,
      includedCount: 2,
      excludedCount: 0,
    });
  });

  it("builds 12 Monday-start weekly buckets across an ISO-week-year boundary", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              completedAt: "2025-12-29T00:00:00",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              completedAt: "2026-01-04T23:59:00",
            }),
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              completedAt: "2026-01-05T10:00:00",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "weekly", new Date(2026, 0, 7, 12, 0));

    expect(model.buckets).toHaveLength(12);
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-01-05");
    expect(model.buckets.find((bucket) => bucket.key === "2025-12-29")?.total).toBe(2);
    expect(model.buckets.find((bucket) => bucket.key === "2026-01-05")?.total).toBe(1);
    expect(model.grandTotal).toBe(3);
  });

  it("uses calendar arithmetic around DST-adjacent days without duplicate keys", () => {
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary(),
      "daily",
      new Date(2026, 2, 10, 12, 0),
    );

    expect(new Set(model.buckets.map((bucket) => bucket.key)).size).toBe(30);
    expect(model.buckets[model.buckets.length - 1]?.key).toBe("2026-03-10");
  });

  it("keeps slug detail optional while falling back to compact ID-only labels", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0001",
          slug: "   ",
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-07-21T10:00:00" })],
        }),
        makeEpicSummary({
          id: "E0002",
          slug: "E0002",
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-07-21T11:00:00" })],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 12, 0));

    expect(
      model.legend.map((entry) => [entry.epicLabel, entry.epicSlug, entry.epicDetailLabel]),
    ).toEqual([
      ["E0001", null, "E0001"],
      ["E0002", "E0002", "E0002"],
    ]);
    expect(describeVelocityBucket(model.buckets[model.buckets.length - 1]!)).toContain(
      "E0001 1, E0002 1",
    );
  });

  it("omits ineligible, invalid, future, and out-of-range completions", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              completedAt: "2026-07-21T10:00:00",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "❌ Cancelled",
              completedAt: "2026-07-21T09:00:00",
            }),
            makeTaskSummary({
              id: "T0003",
              statusText: "🟡 In progress",
              completedAt: "2026-07-21T09:00:00",
            }),
            makeTaskSummary({ id: "T0004", statusText: "✅ Done", completedAt: "not-a-date" }),
            makeTaskSummary({
              id: "T0005",
              statusText: "✅ Done",
              completedAt: "2026-07-21T18:00:00",
            }),
            makeTaskSummary({
              id: "T0006",
              statusText: "✅ Done",
              completedAt: "2026-05-01T10:00:00",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 12, 0));

    expect(model.grandTotal).toBe(1);
    expect(model.unbucketedDoneCount).toBe(1);
    expect(model.legend).toHaveLength(1);
    expect(describeVelocityBucket(model.buckets[model.buckets.length - 1]!)).toContain(
      "1 task completed",
    );
  });

  it.each([
    ["daily", 0],
    ["daily", DAY_MS],
    ["weekly", 0],
    ["weekly", DAY_MS],
  ] as const)("keeps a single-ticket %s range median of %i ms", (mode, ms) => {
    const completed = new Date(2026, 6, 21, 10);
    const task = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: completed.toISOString(),
      kanban: makeMetadata({
        implementationStartedAt: new Date(completed.getTime() - ms).toISOString(),
      }),
    });
    const workspace = makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] });
    const model = deriveKanbanVelocity(workspace, mode, new Date(2026, 6, 21, 12));
    expect(model.grandTotal).toBe(1);
    expect(model.executionTime).toEqual({ medianMs: ms, includedCount: 1, excludedCount: 0 });
  });

  it("computes bucket-wide and range-wide medians across epics while disclosing exclusions", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-20T00:00:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-21T00:00:00Z",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-20T00:00:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-21T12:00:00Z",
            }),
          ],
        }),
        makeEpicSummary({
          id: "E0001",
          tasks: [
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-20T00:00:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-21T06:00:00Z",
            }),
            makeTaskSummary({
              id: "T0004",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  { at: "2026-07-21", fromLane: "Intake", toLane: "Coding", reason: null },
                ],
              }),
              completedAt: "2026-07-21T07:00:00Z",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;

    expect(bucket.total).toBe(4);
    expect(bucket.executionTime).toEqual({
      medianMs: 30 * HOUR_MS,
      includedCount: 3,
      excludedCount: 1,
    });
    expect(model.executionTime).toEqual(bucket.executionTime);
    expect(bucket.rollingExecutionTime).toEqual(bucket.executionTime);
    expect(describeVelocityBucket(bucket)).toContain(
      "7-day rolling median execution time (this day and the six before) 1800 min (3 tickets, 1 excluded)",
    );
  });

  it("displays bucket median execution time once the bucket has five eligible samples", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          id: "E0007",
          tasks: Array.from({ length: 5 }, (_, index) =>
            makeTaskSummary({
              id: `T00${index + 1}`,
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: `2026-07-20T0${index}:00:00Z`,
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: `2026-07-21T0${index}:00:00Z`,
            }),
          ),
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;

    expect(bucket.total).toBe(5);
    expect(bucket.executionTime).toEqual({
      medianMs: DAY_MS,
      includedCount: 5,
      excludedCount: 0,
    });
    expect(describeVelocityBucket(bucket)).toContain(
      "rolling median execution time (this day and the six before) 1440 min (5 tickets, 0 excluded)",
    );
  });

  it.each(["weekly"] as const)("describes ticket populations accessibly in %s mode", (mode) => {
    const model = deriveKanbanVelocity(makeWorkspaceSummary(), mode, new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;
    const cases = [
      [0, 0, "unavailable (0 tickets, 0 tickets excluded)"],
      [1, 1, "unavailable — fewer than 5 tickets (1 ticket, 1 ticket excluded)"],
      [2, 2, "unavailable — fewer than 5 tickets (2 tickets, 2 tickets excluded)"],
      [4, 0, "unavailable — fewer than 5 tickets (4 tickets, 0 tickets excluded)"],
      [5, 2, "1440 min (5 tickets, 2 tickets excluded)"],
    ] as const;

    for (const [includedCount, excludedCount, expected] of cases) {
      const text = describeVelocityBucket({
        ...bucket,
        executionTime: { medianMs: includedCount ? DAY_MS : null, includedCount, excludedCount },
      });
      expect(text).toContain(`median execution time ${expected}`);
      expect(text).not.toMatch(/\bsamples?\b/i);
    }
  });

  it("excludes missing, malformed, date-only, and inverted implementation values while retaining bars", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({
          tasks: [
            makeTaskSummary({
              id: "T0001",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [{ at: null, fromLane: "Intake", toLane: "Coding", reason: null }],
              }),
              completedAt: "2026-07-21T09:00:00Z",
            }),
            makeTaskSummary({
              id: "T0002",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  { at: "not-a-date", fromLane: "Intake", toLane: "Coding", reason: null },
                ],
              }),
              completedAt: "2026-07-21T10:00:00Z",
            }),
            makeTaskSummary({
              id: "T0003",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  { at: "2026-07-21", fromLane: "Intake", toLane: "Coding", reason: null },
                ],
              }),
              completedAt: "2026-07-21T11:00:00Z",
            }),
            makeTaskSummary({
              id: "T0004",
              statusText: "✅ Done",
              createdDate: "2026-01-01T00:00:00Z",
              kanban: makeKanbanMetadata({
                transitions: [
                  {
                    at: "2026-07-22T00:00:00Z",
                    fromLane: "Intake",
                    toLane: "Coding",
                    reason: null,
                  },
                ],
              }),
              completedAt: "2026-07-21T12:00:00Z",
            }),
          ],
        }),
      ],
    });

    const model = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 18, 0));
    const bucket = model.buckets[model.buckets.length - 1]!;

    expect(bucket.total).toBe(4);
    expect(bucket.executionTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 4 });
    expect(model.executionTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 4 });
  });

  it("keeps colors stable across mode changes and omits zero-contribution epics from the legend", () => {
    const workspace = makeWorkspaceSummary({
      epics: [
        makeEpicSummary({ id: "E0001", tasks: [] }),
        makeEpicSummary({
          id: "E0007",
          tasks: [makeTaskSummary({ statusText: "✅ Done", completedAt: "2026-07-20T10:00:00" })],
        }),
      ],
    });

    const daily = deriveKanbanVelocity(workspace, "daily", new Date(2026, 6, 21, 12, 0));
    const weekly = deriveKanbanVelocity(workspace, "weekly", new Date(2026, 6, 21, 12, 0));

    expect(daily.legend.map((entry) => entry.epicId)).toEqual(["E0007"]);
    expect(daily.legend[0].color).toBe(weekly.legend[0].color);
  });

  it("returns a no-data model for null workspaces", () => {
    const model = deriveKanbanVelocity(null, "daily", new Date(2026, 6, 21, 12, 0));

    expect(model.buckets).toHaveLength(30);
    expect(model.grandTotal).toBe(0);
    expect(model.executionTime).toEqual({ medianMs: null, includedCount: 0, excludedCount: 0 });
    expect(model.legend).toEqual([]);
  });

  it("formats execution-time durations as rounded whole minutes", () => {
    expect(formatExecutionTimeDuration(0)).toBe("0 min");
    expect(formatExecutionTimeDuration(90 * 1000)).toBe("2 min");
    expect(formatExecutionTimeDuration(90 * 60 * 1000)).toBe("90 min");
    expect(formatExecutionTimeDuration(12 * HOUR_MS)).toBe("720 min");
    expect(formatExecutionTimeDuration(DAY_MS)).toBe("1440 min");
    expect(formatExecutionTimeDuration(36 * HOUR_MS)).toBe("2160 min");
    expect(formatExecutionTimeDuration(null)).toBeNull();
  });
});

describe("Daily 7-day rolling execution-time median", () => {
  const MIN = 60 * 1000;
  const now = new Date(2026, 6, 21, 18, 0);

  function done(day: number, minutes: number, hour = 12) {
    const completed = new Date(2026, 6, day, hour, 0);
    return makeTaskSummary({
      statusText: "✅ Done",
      completedAt: completed.toISOString(),
      kanban: makeMetadata({
        implementationStartedAt: new Date(completed.getTime() - minutes * MIN).toISOString(),
      }),
    });
  }
  function derive(epics: Array<ReturnType<typeof makeEpicSummary>>, at = now, offset = 0) {
    return deriveKanbanVelocity(makeWorkspaceSummary({ epics }), "daily", at, offset);
  }
  const rolling = (model: ReturnType<typeof derive>, key: string) =>
    model.buckets.find((bucket) => bucket.key === key)!.rollingExecutionTime!;

  it("pools raw durations across the window instead of averaging daily medians", () => {
    const model = derive([
      makeEpicSummary({
        id: "E0001",
        tasks: [done(20, 10), done(20, 10), done(20, 10), done(21, 100)],
      }),
    ]);
    expect(rolling(model, "2026-07-21")).toEqual({
      medianMs: 10 * MIN,
      includedCount: 4,
      excludedCount: 0,
    });
    expect(model.buckets.at(-1)!.executionTime.medianMs).toBe(100 * MIN);
  });

  it("uses the midpoint for even populations pooled across epics", () => {
    const model = derive([
      makeEpicSummary({ id: "E0001", tasks: [done(19, 10)] }),
      makeEpicSummary({ id: "E0002", tasks: [done(21, 30)] }),
    ]);
    expect(rolling(model, "2026-07-21").medianMs).toBe(20 * MIN);
  });

  it("includes D-6 and drops D-7, and never borrows future completions", () => {
    const model = derive([makeEpicSummary({ tasks: [done(14, 50), done(15, 70), done(21, 90)] })]);
    expect(rolling(model, "2026-07-21")).toMatchObject({ includedCount: 2, medianMs: 80 * MIN });
    expect(rolling(model, "2026-07-20")).toMatchObject({ includedCount: 2, medianMs: 60 * MIN });
    expect(rolling(model, "2026-07-14")).toMatchObject({ includedCount: 1, medianMs: 50 * MIN });
  });

  it("plots single tickets and valid zero, and leaves empty/all-excluded windows null", () => {
    const zero = done(21, 0);
    const bad = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: new Date(2026, 6, 2, 12).toISOString(),
      kanban: makeMetadata({ implementationStartedAt: null }),
    });
    const model = derive([makeEpicSummary({ tasks: [zero, bad, done(10, 25)] })]);
    expect(rolling(model, "2026-07-21")).toMatchObject({ medianMs: 0, includedCount: 1 });
    expect(rolling(model, "2026-07-10")).toMatchObject({ medianMs: 25 * MIN, includedCount: 1 });
    expect(rolling(model, "2026-07-02")).toEqual({
      medianMs: null,
      includedCount: 0,
      excludedCount: 1,
    });
    expect(rolling(model, "2026-07-17")).toEqual({
      medianMs: null,
      includedCount: 0,
      excludedCount: 0,
    });
  });

  it("looks back before the visible period without changing bars, totals or range stats", () => {
    const base = [done(21, 60)];
    const lookback = [
      done(21, 60),
      makeTaskSummary({
        statusText: "✅ Done",
        completedAt: new Date(2026, 5, 20, 12).toISOString(),
        kanban: makeMetadata({
          implementationStartedAt:
            new Date(2026, 5, 20, 12).getTime() - 600 * MIN > 0
              ? new Date(new Date(2026, 5, 20, 12).getTime() - 600 * MIN).toISOString()
              : null,
        }),
      }),
    ];
    const without = derive([makeEpicSummary({ tasks: base })]);
    const withLookback = derive([makeEpicSummary({ tasks: lookback })]);
    expect(rolling(withLookback, "2026-06-22")).toMatchObject({
      medianMs: 600 * MIN,
      includedCount: 1,
    });
    expect(rolling(without, "2026-06-22")).toMatchObject({ medianMs: null });
    expect(withLookback.grandTotal).toBe(without.grandTotal);
    expect(withLookback.executionTime).toEqual(without.executionTime);
    expect(withLookback.legend).toEqual(without.legend);
    expect(withLookback.buckets.map((b) => b.total)).toEqual(without.buckets.map((b) => b.total));
    expect(withLookback.period.maxOffset).toBeGreaterThanOrEqual(0);
  });

  it("gives no-completion days a rolling value and leaves Weekly buckets without one", () => {
    const epics = [makeEpicSummary({ tasks: [done(19, 40)] })];
    const model = derive(epics);
    const quiet = model.buckets.find((b) => b.key === "2026-07-21")!;
    expect(quiet.total).toBe(0);
    expect(quiet.rollingExecutionTime).toMatchObject({ medianMs: 40 * MIN, includedCount: 1 });
    expect(describeVelocityBucket(quiet)).toContain(
      "7-day rolling median execution time (this day and the six before) 40 min (1 ticket, 0 excluded)",
    );
    const weekly = deriveKanbanVelocity(makeWorkspaceSummary({ epics }), "weekly", now);
    expect(weekly.buckets.every((b) => b.rollingExecutionTime === undefined)).toBe(true);
  });

  it("uses local calendar dates across month and year edges", () => {
    const at = new Date(2027, 0, 3, 12);
    const completed = new Date(2026, 11, 28, 9, 0);
    const task = makeTaskSummary({
      statusText: "✅ Done",
      completedAt: completed.toISOString(),
      kanban: makeMetadata({
        implementationStartedAt: new Date(completed.getTime() - 15 * MIN).toISOString(),
      }),
    });
    const model = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] }),
      "daily",
      at,
    );
    expect(rolling(model, "2027-01-03").includedCount).toBe(1);
    expect(rolling(model, "2026-12-27").includedCount).toBe(0);
    const later = deriveKanbanVelocity(
      makeWorkspaceSummary({ epics: [makeEpicSummary({ tasks: [task] })] }),
      "daily",
      new Date(2027, 0, 4, 12),
    );
    expect(rolling(later, "2027-01-04").includedCount).toBe(0);
  });
});
