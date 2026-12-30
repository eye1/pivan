import { describe, expect, it } from "vitest";
import {
  deriveSessionCost,
  describeSessionCostBucket,
  formatCost,
} from "../features/kanban/model/kanbanSessionCost";
import { deriveKanbanVelocity } from "../features/kanban/model/kanbanVelocity";
import type { SessionCostDay, SessionCostType } from "../shared/sessionCost";
import type { EpicSummary } from "../types";

const now = new Date(2026, 6, 21, 12, 0);

function day(
  date: string,
  type: SessionCostType,
  knownCostUsd: number | null,
  incomplete = false,
  model: string | null = "p/m",
  epicId: string | null = null,
): SessionCostDay {
  return { date, type, model, epicId, knownCostUsd, incomplete };
}

const days = [
  day("2026-07-13", "other", 4),
  day("2026-07-13", "planning", 1),
  day("2026-07-19", "implementation", 2),
  day("2026-07-20", "implementation", 3, true),
  day("2026-07-20", "duty", null, true),
  day("2025-01-01", "review", 100),
];

function derive(mode: "daily" | "weekly" | "monthly", completeFrom: string | null = null) {
  const { buckets } = deriveKanbanVelocity(null, mode, now);
  return deriveSessionCost(days, buckets, mode, completeFrom);
}

describe("session cost buckets", () => {
  it("adds the same days into days, weeks and months within the period", () => {
    for (const mode of ["daily", "weekly", "monthly"] as const) {
      const model = derive(mode);
      expect(model.known).toBe(10);
      expect(model.buckets.reduce((sum, bucket) => sum + (bucket.known ?? 0), 0)).toBe(10);
    }
    const weeks = derive("weekly").buckets.filter((bucket) => bucket.entries.length);
    expect(weeks.map((bucket) => [bucket.key, bucket.known])).toEqual([
      ["2026-07-13", 7],
      ["2026-07-20", 3],
    ]);
  });

  it("keeps one type order and leaves out types without cost in the period", () => {
    expect(derive("monthly").legend.map((entry) => entry.label)).toEqual([
      "Planning",
      "Implementation",
      "Epic assistant",
      "Other",
    ]);
  });

  it("combines historical Epic assistant and Duty costs in each period's series", () => {
    const own = [day("2026-07-13", "epicAssistant", 11.02), day("2026-07-13", "duty", 13.52, true)];
    for (const mode of ["daily", "weekly", "monthly"] as const) {
      const { buckets } = deriveKanbanVelocity(null, mode, now);
      const cost = deriveSessionCost(own, buckets, mode, null);
      const bucket = cost.buckets.find((entry) => entry.entries.length)!;
      expect(cost.legend).toEqual([
        expect.objectContaining({ label: "Epic assistant", known: 24.54, incomplete: true }),
      ]);
      expect(bucket.entries).toEqual(cost.legend);
      expect(cost.known).toBe(24.54);
      expect(describeSessionCostBucket(bucket)).toContain("Epic assistant $24.54 + unknown");
    }
  });

  it("words partial and unknown cost as the Sessions card does", () => {
    const model = derive("daily");
    const partial = model.buckets.find((bucket) => bucket.key === "2026-07-20")!;
    expect(formatCost(model)).toBe("$10.00 + unknown");
    expect(partial.entries.map(formatCost)).toEqual(["$3.00 + unknown", "Unknown"]);
    expect(model.partialBuckets).toBe(1);
  });

  it("marks buckets that start before the complete-from date", () => {
    const model = derive("weekly", "2026-07-15");
    const pending = model.buckets.filter((bucket) => bucket.pending).map((bucket) => bucket.key);
    expect(pending).toContain("2026-07-13");
    expect(pending).not.toContain("2026-07-20");
    expect(describeSessionCostBucket(model.buckets[10]!)).toContain("still being added");
  });
});

describe("session cost by model", () => {
  const { buckets } = deriveKanbanVelocity(null, "monthly", now);
  const of = (model: string | null, usd: number | null) =>
    day("2026-07-13", "review", usd, false, model);
  const byModel = (own: SessionCostDay[]) =>
    deriveSessionCost(own, buckets, "monthly", null, "model");

  it("shows the top eight over the period, then other and unknown", () => {
    const own = [
      of(null, 1000),
      ...Array.from({ length: 10 }, (_, index) => of(`p/model-${index}`, index + 1)),
      day("2026-06-02", "duty", 20, false, "p/model-0"),
    ];
    const model = byModel(own);
    expect(model.legend.map((entry) => [entry.label, entry.known])).toEqual([
      ["model-0", 21],
      ["model-9", 10],
      ["model-8", 9],
      ["model-7", 8],
      ["model-6", 7],
      ["model-5", 6],
      ["model-4", 5],
      ["model-3", 4],
      ["Other models", 5],
      ["Unknown model", 1000],
    ]);
    expect(new Set(model.legend.map((entry) => entry.color)).size).toBe(10);
    expect(model.known).toBe(model.legend.reduce((sum, entry) => sum + entry.known!, 0));
    expect(model.known).toBe(deriveSessionCost(own, buckets, "monthly", null).known);
  });

  it("keeps the ninth model named and includes it in provider disambiguation", () => {
    const own = [
      ...Array.from({ length: 7 }, (_, index) => of(`p/model-${index}`, index + 2)),
      of("p/shared", 10),
      of("q/shared", 1),
    ];
    const model = byModel(own);
    expect(model.legend).toHaveLength(9);
    expect(model.legend.at(-1)).toMatchObject({ label: "shared (q)", known: 1 });
    expect(model.legend[0]).toMatchObject({ label: "shared (p)", known: 10 });
    expect(new Set(model.legend.map((entry) => entry.color)).size).toBe(9);
    expect(model.buckets.find((bucket) => bucket.entries.length)?.entries).toEqual(model.legend);
  });

  function month(own: SessionCostDay[], key: string) {
    const period = [{ key, label: key, detailLabel: key }];
    return deriveSessionCost(own, period, "monthly", null, "model");
  }

  const colorsOf = (model: ReturnType<typeof month>) =>
    Object.fromEntries(model.legend.map((entry) => [entry.label, entry.color]));
  const on = (date: string, model: string, usd = 1) => day(date, "review", usd, false, model);

  it("keeps a model's colour in neighbouring months while later cost changes the ranking", () => {
    const own = [on("2026-06-02", "p/alpha", 21), on("2026-06-03", "p/beta", 10)];
    const before = colorsOf(month(own, "2026-06-01"));
    const later = [
      ...own,
      on("2026-07-01", "p/alpha", 5),
      on("2026-07-01", "p/beta", 500),
      on("2026-07-02", "p/gamma", 900),
    ];
    const july = month(later, "2026-07-01");
    expect(july.legend.map((entry) => entry.label)).toEqual(["gamma", "beta", "alpha"]);
    expect(colorsOf(month(later, "2026-06-01"))).toEqual(before);
    expect(colorsOf(july)).toMatchObject(before);
  });

  const onePerColour = [
    ...Array.from({ length: 12 }, (_, index) =>
      on(
        `2026-05-${String(index + 1).padStart(2, "0")}`,
        `p/model-${String(index).padStart(2, "0")}`,
      ),
    ),
    on("2026-05-20", "p/model-00"),
  ];
  const may = (label: string) =>
    month(onePerColour.slice(0, 8), "2026-05-01").legend.find((entry) => entry.label === label)!
      .color;

  it("gives a new model the colour unused longest once all are taken", () => {
    const own = [...onePerColour, on("2026-07-01", "p/newcomer")];
    expect(month(own, "2026-07-01").legend[0]!.color).toBe(may("model-01"));
  });

  it("never shows two models in one colour: the one that had it first keeps it", () => {
    const own = [
      ...onePerColour,
      on("2026-06-01", "p/newcomer"),
      on("2026-07-01", "p/newcomer", 9),
      on("2026-07-02", "p/model-01", 1),
    ];
    const june = colorsOf(month(own, "2026-06-01"));
    const july = colorsOf(month(own, "2026-07-01"));
    expect(june.newcomer).toBe(may("model-01"));
    expect(july["model-01"]).toBe(may("model-01"));
    expect(july.newcomer).not.toBe(july["model-01"]);
  });

  it("drops only complete zero or absent named costs, without creating an Other entry", () => {
    const own = [
      ...Array.from({ length: 6 }, (_, index) => of(`p/paid-${index}`, index + 1)),
      of("p/a-zero", 0),
      of("p/b-absent", null),
      of("p/tiny", 0.001),
      of("p/z-partial", 0),
      day("2026-07-14", "duty", null, true, "p/z-partial"),
    ];
    const model = month(own, "2026-07-01");
    const tail = model.legend.slice(6);
    expect(tail.map(({ label, known, incomplete }) => [label, known, incomplete])).toEqual([
      ["tiny", 0.001, false],
      ["z-partial", 0, true],
    ]);
    expect(model.buckets[0]!.entries).toEqual(model.legend);
    expect(model.known).toBeCloseTo(21.001);
    expect(model.incomplete).toBe(true);
  });

  it("breaks ties by name and names the provider only for two alike", () => {
    const model = byModel([of("b/same", 1), of("a/same", 1), of("a/vendor/other", 1)]);
    expect(model.legend.map((entry) => entry.label)).toEqual([
      "same (a)",
      "vendor/other",
      "same (b)",
    ]);
  });
});

describe("session cost by epic", () => {
  const { buckets } = deriveKanbanVelocity(null, "monthly", now);
  const id = (number: number) => `E${String(number).padStart(4, "0")}`;
  const epics = Array.from(
    { length: 14 },
    (_, index) => ({ id: id(index + 1), slug: `slug-${index + 1}`, tasks: [] }) as never,
  ) as EpicSummary[];
  const of = (epicId: string | null, usd: number, date = "2026-07-13") =>
    day(date, "review", usd, false, "p/m", epicId);
  const byEpic = (own: SessionCostDay[], key?: string) =>
    deriveSessionCost(
      own,
      key ? [{ key, label: key, detailLabel: key }] : buckets,
      "monthly",
      null,
      "epic",
      epics,
    );
  const colorOf = (model: ReturnType<typeof byEpic>, label: string) =>
    model.legend.find((entry) => entry.label.startsWith(label))!.color;

  it("shows the top eight epics, then other and no epic, adding up to the total", () => {
    const own = [
      of(null, 1000),
      of("E0099", 500),
      ...Array.from({ length: 9 }, (_, index) => of(id(index + 1), index + 1)),
    ];
    const model = byEpic(own);
    expect(model.legend.map((entry) => entry.label)).toEqual([
      "E0099",
      "E0009 — slug-9",
      "E0008 — slug-8",
      "E0007 — slug-7",
      "E0006 — slug-6",
      "E0005 — slug-5",
      "E0004 — slug-4",
      "E0003 — slug-3",
      "Other epics",
      "No epic",
    ]);
    expect(new Set(model.legend.map((entry) => entry.color)).size).toBe(10);
    expect(model.legend.reduce((sum, entry) => sum + entry.known!, 0)).toBe(model.known);
    expect(model.known).toBe(deriveSessionCost(own, buckets, "monthly", null).known);
  });

  it.each(["daily", "weekly", "monthly"] as const)(
    "gives the first 13 epics distinct colours shared with Velocity in %s",
    (mode) => {
      const current = epics.slice(0, 13);
      const velocity = deriveKanbanVelocity(
        {
          epics: current.map((epic) => ({
            ...epic,
            tasks: [{ statusText: "✅ Done", completedAt: "2026-07-13T12:00:00Z" }],
          })),
        } as never,
        mode,
        now,
      );
      expect(new Set(velocity.legend.map((entry) => entry.color)).size).toBe(13);
      for (const cohort of [current.slice(0, 9), current.slice(9)]) {
        const cost = deriveSessionCost(
          cohort.map((epic, index) => of(epic.id, cohort.length - index)),
          velocity.buckets,
          mode,
          null,
          "epic",
          current,
        );
        expect(cost.legend.map(({ label, color }) => [label, color])).toEqual(
          velocity.legend
            .filter((entry) => cohort.some((epic) => epic.id === entry.epicId))
            .map(({ epicDetailLabel, color }) => [epicDetailLabel, color]),
        );
        expect(cost.buckets.find((bucket) => bucket.entries.length)?.entries).toEqual(cost.legend);
      }
    },
  );

  it("keeps epic colours in neighbouring months when rank changes", () => {
    const own = [
      of("E0002", 1, "2026-06-02"),
      of("E0005", 9, "2026-06-02"),
      of("E0002", 9),
      of("E0005", 1),
    ];
    const velocity = deriveKanbanVelocity(
      {
        epics: epics.map((epic) => ({
          ...epic,
          tasks: [{ statusText: "✅ Done", completedAt: "2026-07-13T12:00:00Z" }],
        })),
      } as never,
      "monthly",
      now,
    ).legend;
    for (const label of ["E0002", "E0005"]) {
      const expected = velocity.find((entry) => entry.epicId === label)?.color;
      expect(colorOf(byEpic(own, "2026-06-01"), label)).toBe(expected);
      expect(colorOf(byEpic(own, "2026-07-01"), label)).toBe(expected);
    }
  });

  it("leaves a shared colour with the epic that cost something first", () => {
    const shared = colorOf(byEpic([of("E0001", 1)]), "E0001");
    const sameDay = byEpic([of("E0001", 1), of("E0014", 50)]);
    expect(colorOf(sameDay, "E0001")).toBe(shared);
    expect(colorOf(sameDay, "E0014")).not.toBe(shared);
    const laterEpicFirst = byEpic([of("E0001", 900), of("E0014", 1, "2026-06-02")]);
    expect(colorOf(laterEpicFirst, "E0014")).toBe(shared);
    expect(colorOf(laterEpicFirst, "E0001")).not.toBe(shared);
  });
});
