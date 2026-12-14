import { describe, expect, it } from "vitest";
import {
  buildCompletionColors,
  deriveAreaBreakdown,
  deriveTypeBreakdown,
  selectBreakdownEpic,
} from "../features/kanban/model/kanbanCompletionBreakdown";
import { deriveKanbanVelocity } from "../features/kanban/model/kanbanVelocity";
import { buildCompletionBreakdownChart } from "../features/kanban/model/kanbanCompletionBreakdownChart";
import {
  makeEpicSummary,
  makeKanbanMetadata,
  makeTaskSummary,
  makeWorkspaceSummary,
} from "./factories";

const now = new Date(2026, 6, 21, 12);
const completion = (workType: string, area = "ui", completedAt = "2026-07-20T12:00:00") =>
  makeTaskSummary({
    statusText: "✅ Done",
    completedAt,
    kanban: makeKanbanMetadata({ classification: { workType, area } }),
  });

const workspace = makeWorkspaceSummary({
  epics: [
    makeEpicSummary({ id: "E0001", tasks: [] }),
    makeEpicSummary({
      id: "E0002",
      tasks: [
        completion(" fix ", "harness CLI"),
        completion("fix", "harness-cli"),
        completion(" ", " "),
        completion("docs", "notes", "2025-01-15T12:00:00"),
        { ...completion("ignored"), completedAt: null },
        completion("ignored", "ignored", "invalid"),
        completion("ignored", "ignored", "2026-07-21T13:00:00"),
        { ...completion("ignored"), statusText: "❌ Cancelled" },
      ],
    }),
    makeEpicSummary({
      id: "E0003",
      tasks: [{ ...completion("ignored"), kanban: null }, completion("feature", "infra")],
    }),
  ],
});

const colors = buildCompletionColors(workspace.epics);

describe("Kanban completion breakdown", () => {
  it.each(["daily", "weekly", "monthly"] as const)(
    "matches every %s Velocity bucket in current and previous periods",
    (mode) => {
      for (const offset of [0, 1, Number.MAX_VALUE]) {
        const velocity = deriveKanbanVelocity(workspace, mode, now, offset);
        const byType = deriveTypeBreakdown(workspace.epics, velocity, now, colors);
        expect(byType.buckets.map(({ key, total }) => [key, total])).toEqual(
          velocity.buckets.map(({ key, total }) => [key, total]),
        );
        for (const epic of workspace.epics) {
          const byArea = deriveAreaBreakdown(epic, velocity, now, colors);
          expect(byArea.buckets.map(({ key, total }) => [key, total])).toEqual(
            velocity.buckets.map(({ key, segments }) => [
              key,
              segments.find((segment) => segment.epicId === epic.id)?.count ?? 0,
            ]),
          );
        }
      }
    },
  );

  it.each(["daily", "weekly", "monthly"] as const)(
    "preserves category order, colours and exact %s totals in both area stacks",
    (mode) => {
      const velocity = deriveKanbanVelocity(workspace, mode, now);
      const models = [
        deriveTypeBreakdown(workspace.epics, velocity, now, colors),
        deriveAreaBreakdown(workspace.epics[1], velocity, now, colors),
      ];
      for (const model of models) {
        const { series } = buildCompletionBreakdownChart(model, mode);
        expect(series).toEqual(
          model.legend.map(({ id, color }) =>
            expect.objectContaining({
              id,
              type: "line",
              stack: "completed",
              stackStrategy: "all",
              smooth: false,
              areaStyle: { color, opacity: expect.any(Number) },
              data: model.buckets.map(
                ({ segments }) => segments.find((segment) => segment.id === id)?.count ?? 0,
              ),
            }),
          ),
        );
      }
    },
  );

  it("marks an isolated completion without marking zero buckets", () => {
    const velocity = deriveKanbanVelocity(workspace, "daily", now);
    const model = deriveAreaBreakdown(workspace.epics[2], velocity, now, colors);
    const populated = model.buckets.findIndex(({ total }) => total > 0);
    for (const buckets of [model.buckets, [model.buckets[populated]]]) {
      const { series } = buildCompletionBreakdownChart({ ...model, buckets }, "daily");
      const [plot] = series as Array<{
        symbolSize: (value: number, params: { dataIndex: number }) => number;
      }>;
      expect(
        buckets.map(({ total }, dataIndex) => plot.symbolSize(total, { dataIndex }) > 0),
      ).toEqual(buckets.map(({ total }) => total > 0));
    }
  });

  it("retains missing categories, trims values and does not merge historical spellings", () => {
    const velocity = deriveKanbanVelocity(workspace, "daily", now);
    expect(deriveTypeBreakdown(workspace.epics, velocity, now, colors).legend).toEqual([
      expect.objectContaining({ label: "Unclassified", count: 2 }),
      expect.objectContaining({ label: "fix", count: 2 }),
      expect.objectContaining({ label: "feature", count: 1 }),
    ]);
    const { legend } = deriveAreaBreakdown(workspace.epics[1], velocity, now, colors);
    expect(legend.map(({ label }) => label)).toEqual(
      expect.arrayContaining(["Unclassified", "harness CLI", "harness-cli"]),
    );
    expect(legend).toHaveLength(3);
  });

  it("ranks the eight largest categories in the period and groups the rest per bucket", () => {
    const epics = [
      makeEpicSummary({
        tasks: [
          ...Array.from({ length: 8 }, (_, index) => [
            completion(`top ${index}`),
            completion(`top ${index}`),
          ]).flat(),
          completion("tail 1"),
          completion("tail <2>", "ui", "2026-07-21T11:00:00"),
          ...Array.from({ length: 20 }, () => completion("historic", "ui", "2026-05-10T12:00:00")),
        ],
      }),
    ];
    const fixture = makeWorkspaceSummary({ epics });
    const palette = buildCompletionColors(epics);
    const model = deriveTypeBreakdown(
      epics,
      deriveKanbanVelocity(fixture, "daily", now),
      now,
      palette,
    );
    expect(model.legend).toHaveLength(9);
    expect(new Set(model.legend.map(({ color }) => color)).size).toBe(9);
    expect(model.legend.slice(0, 8).map(({ label }) => label)).toEqual(
      Array.from({ length: 8 }, (_, index) => `top ${index}`),
    );
    const other = model.legend[8];
    expect(other).toMatchObject({ label: "Other", count: 2 });
    expect(new Map(other.members?.map(({ label, count }) => [label, count]))).toEqual(
      new Map([
        ["tail 1", 1],
        ["tail <2>", 1],
      ]),
    );
    expect(model.buckets.at(-1)?.segments).toEqual([
      expect.objectContaining({
        label: "Other",
        count: 1,
        members: [{ label: "tail <2>", count: 1 }],
      }),
    ]);
    let pointer: number | null = 0.5;
    const option = buildCompletionBreakdownChart(model, "daily", () => pointer);
    expect(option.tooltip).toMatchObject({ trigger: "axis", axisPointer: { type: "line" } });
    const { formatter } = option.tooltip as { formatter: (items: unknown) => string };
    const text = (index: number, value: number | null) => {
      pointer = value;
      return formatter([{ dataIndex: index }]);
    };
    const latest = model.buckets.length - 1;
    const tooltip = text(latest, 0.5);
    expect(tooltip).toContain("Other: 1 (tail &lt;2&gt;: 1)");
    expect(tooltip).toContain("Completed: 1");
    expect(tooltip).not.toContain("tail 1");
    const prior = latest - 1;
    expect(text(prior, 1)).toContain("top 0: 2");
    expect(text(prior, 5)).toContain("top 2: 2");
    expect(text(prior, 16.5)).toContain("Other: 1 (tail 1: 1)");
    expect(text(prior, 18)).not.toContain("top 0");
    expect(text(0, 0)).toContain("No completed tasks");
    const one = text(prior, 1);
    expect(one).toContain("top 0: 2");
    expect(one).not.toContain("Other:");
    expect(one).toContain("Completed: 17");
    const off = text(prior, 18);
    expect(off).toContain("Completed: 17");
    expect(off).not.toContain("top 0");
    expect(text(0, null)).toContain("No completed tasks");
    const emptyWithZero = {
      ...model.buckets[0],
      segments: [{ ...model.legend[0], count: 0 }],
    };
    const zeroOption = buildCompletionBreakdownChart(
      { ...model, buckets: [emptyWithZero] },
      "daily",
      () => 0,
    );
    const zeroFormatter = (zeroOption.tooltip as { formatter: (items: unknown) => string })
      .formatter;
    expect(zeroFormatter([{ dataIndex: 0 }])).not.toContain(model.legend[0].label);
    const weekly = deriveTypeBreakdown(
      epics,
      deriveKanbanVelocity(fixture, "weekly", now),
      now,
      palette,
    );
    expect(weekly.legend.find(({ label }) => label === "top 3")?.color).toBe(model.legend[3].color);
  });

  it("defaults to the most active epic, respects selection and falls back without completions", () => {
    const velocity = deriveKanbanVelocity(workspace, "daily", now);
    const empty = deriveKanbanVelocity(workspace, "daily", now, 1);
    expect(selectBreakdownEpic(workspace.epics, velocity, null)?.id).toBe("E0002");
    expect(selectBreakdownEpic(workspace.epics, velocity, "E0003")?.id).toBe("E0003");
    expect(selectBreakdownEpic(workspace.epics, empty, "missing")?.id).toBe("E0001");
    expect(selectBreakdownEpic([], velocity, null)).toBeUndefined();
  });
});
