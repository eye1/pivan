import { describe, expect, it } from "vitest";
import type { ChangeSize } from "../shared/changeSize";
import type { KanbanPullRequest } from "../shared/kanban";
import {
  buildChangeSizeChartOption,
  DEFAULT_CHANGE_SIZE_CHART_THEME,
  changeSizeChartHeight,
  changeSizeChartLabel,
  changeSizeChartRows,
  changeSizeTotalText,
} from "../shared/ui/changeSizeChartOption";
import {
  findTaskKanban,
  recordedHandoffChangeSizes,
} from "../features/session-interaction/domain/handoffChangeSizes";
import { parsePiTaskHandoff } from "../features/session-interaction/domain/piMarkdown";

const counts = (files: number, lines: [number, number], chars: [number, number]) => ({
  files,
  linesAdded: lines[0],
  linesRemoved: lines[1],
  charsAdded: chars[0],
  charsRemoved: chars[1],
});

const size: ChangeSize = {
  schemaVersion: 1,
  baseCommit: "a".repeat(40),
  mergeCommit: "b".repeat(40),
  rulesSource: "default",
  rulesVersion: "default-1",
  fallback: { used: false, reason: null },
  truncated: false,
  totals: {
    headline: counts(3, [60, 20], [2500, 1000]),
    all: counts(4, [460, 20], [9500, 1000]),
  },
  categories: [
    {
      ...counts(2, [50, 20], [2000, 1000]),
      id: "production",
      label: "Production code",
      headline: true,
      languages: [
        { ...counts(1, [30, 0], [1200, 0]), language: "Rust" },
        { ...counts(1, [20, 20], [800, 1000]), language: "TypeScript" },
      ],
    },
    {
      ...counts(1, [10, 0], [500, 0]),
      id: "test",
      label: "Tests",
      headline: true,
      languages: [{ ...counts(1, [10, 0], [500, 0]), language: "TypeScript" }],
    },
    {
      ...counts(1, [400, 0], [7000, 0]),
      id: "generated",
      label: "Lockfiles / generated",
      headline: false,
      languages: [{ ...counts(1, [400, 0], [7000, 0]), language: "JSON" }],
    },
  ],
  renameCount: 0,
  binaryFiles: 0,
};

type Series = { name: string; data: Array<number | null>; markLine?: unknown };
type Option = {
  series: Series[];
  yAxis: { data: string[]; inverse: boolean };
  xAxis: { min: number; max: number };
  tooltip: { formatter: (params: Array<{ dataIndex: number }>) => string };
};

function option(metric: "characters" | "lines", value: ChangeSize = size) {
  return buildChangeSizeChartOption(
    changeSizeChartRows(value, metric),
    metric,
  ) as unknown as Option;
}

describe("change-size chart option", () => {
  it.each([
    ["characters", [2000, 500, null, 7000], [-1000, -0, null, -0]],
    ["lines", [50, 10, null, 400], [-20, -0, null, -0]],
  ] as const)(
    "draws %s as added right and removed left, in table order",
    (metric, added, removed) => {
      const chart = option(metric);
      expect(chart.yAxis.inverse).toBe(true);
      expect(chart.yAxis.data).toEqual([
        "Production code (2)",
        "Tests · TypeScript (1)",
        "Not in total",
        "Lockfiles / generated · JSON (1)",
      ]);
      expect(chart.series.map(({ name }) => name)).toEqual(["Added", "Removed"]);
      expect(chart.series[0].data).toEqual(added);
      expect(chart.series[1].data).toEqual(removed);
      expect(chart.xAxis.min).toBe(-chart.xAxis.max);
    },
  );

  it.each(["characters", "lines"] as const)(
    "draws one theme-colored zero reference without markers or labels in %s",
    (metric) => {
      const muted = "#565a60";
      const chart = buildChangeSizeChartOption(changeSizeChartRows(size, metric), metric, {
        ...DEFAULT_CHANGE_SIZE_CHART_THEME,
        muted,
      }) as unknown as Option;
      expect(chart.series.flatMap(({ markLine }) => (markLine ? [markLine] : []))).toEqual([
        {
          data: [{ xAxis: 0 }],
          symbol: "none",
          silent: true,
          label: { show: false },
          lineStyle: { color: muted, type: "solid", width: 2 },
        },
      ]);
    },
  );

  it.each([
    ["only added", { ...size.categories[1], linesRemoved: 0, charsRemoved: 0 }],
    ["only removed", { ...size.categories[1], linesAdded: 0, charsAdded: 0, charsRemoved: 300 }],
  ])("keeps zero centred for a single category with %s", (_, category) => {
    const chart = option("characters", { ...size, categories: [category] });
    expect(chart.yAxis.data).toEqual(["Tests · TypeScript (1)"]);
    expect(chart.xAxis.min).toBe(-chart.xAxis.max);
    expect(chart.xAxis.max).toBeGreaterThan(0);
  });

  it.each([
    ["characters", [1200, 800], [-0, -1000]],
    ["lines", [30, 20], [-0, -20]],
  ] as const)(
    "puts expanded language amounts below their own category in %s",
    (metric, added, removed) => {
      const expanded = new Set(["production", "generated", "test"]);
      const rows = changeSizeChartRows(size, metric, expanded);
      const chart = buildChangeSizeChartOption(rows, metric) as unknown as Option;
      expect(chart.yAxis.data).toEqual([
        "Production code (2)",
        "Rust (1)",
        "TypeScript (1)",
        "Tests · TypeScript (1)",
        "Not in total",
        "Lockfiles / generated · JSON (1)",
      ]);
      expect(chart.series[0].data.slice(1, 3)).toEqual(added);
      expect(chart.series[1].data.slice(1, 3)).toEqual(removed);
      expect(chart.xAxis.min).toBe(option(metric).xAxis.min);
      expect(chart.xAxis.max).toBe(option(metric).xAxis.max);
    },
  );

  it.each(["characters", "lines"] as const)(
    "labels category and language file counts in %s tooltips, including excluded rows",
    (metric) => {
      const excluded = { ...size.categories[0], id: "excluded", headline: false };
      const record = { ...size, categories: [size.categories[0], excluded] };
      const rows = changeSizeChartRows(record, metric, new Set(["production", "excluded"]));
      const chart = buildChangeSizeChartOption(rows, metric) as unknown as Option;
      const tooltip = (index: number) => chart.tooltip.formatter([{ dataIndex: index }]);
      const units = metric === "characters" ? "chars" : "lines";
      const added = metric === "characters" ? "2.0k" : "50";
      const removed = metric === "characters" ? "1.0k" : "20";
      expect(tooltip(0)).toBe(
        `<strong>Production code</strong><br/>Files changed: 2<br/>Added: +${added} ${units}<br/>Removed: −${removed} ${units}`,
      );
      expect(tooltip(1)).toContain("<strong>Rust</strong><br/>Files changed: 1<br/>Added:");
      expect(tooltip(3)).toBe("");
      expect(tooltip(4)).toContain("Files changed: 2<br/>Added:");
      expect(tooltip(4)).toContain("<br/>Not in total");
      expect(tooltip(5)).toContain("<strong>Rust</strong><br/>Files changed: 1<br/>Added:");
      expect(tooltip(5)).toContain("<br/>Not in total");
    },
  );

  it("puts excluded language rows after the divider without adding them to the total", () => {
    const excluded = { ...size.categories[0], headline: false };
    const record = { ...size, categories: [size.categories[1], excluded] };
    const rows = changeSizeChartRows(record, "characters", new Set([excluded.id]));
    expect(rows.map(({ kind, label }) => [kind, label])).toEqual([
      ["category", "Tests · TypeScript (1)"],
      ["divider", "Not in total"],
      ["category", "Production code (2)"],
      ["language", "Rust (1)"],
      ["language", "TypeScript (1)"],
    ]);
    const label = changeSizeChartLabel("Change size", record, "characters", rows);
    expect(label).toContain("Rust (1) +1.2k −0; TypeScript (1) +800 −1.0k");
    expect(label).toContain("Total · 3 files · +2.5k / −1.0k chars.");
  });

  it("states totals, height and an accessible summary per metric", () => {
    expect(changeSizeTotalText(size, "characters")).toBe("Total · 3 files · +2.5k / −1.0k chars");
    expect(changeSizeTotalText(size, "lines")).toBe("Total · 3 files · +60 / −20 lines");
    expect(changeSizeChartHeight(4)).toBeGreaterThan(changeSizeChartHeight(1));
    const rows = changeSizeChartRows(size, "characters");
    expect(changeSizeChartLabel("Change size for PR #7", size, "characters", rows)).toBe(
      "Change size for PR #7, chars added and removed by category: Production code (2) +2.0k −1.0k; Tests · TypeScript (1) +500 −0; Not in total:; Lockfiles / generated · JSON (1) +7.0k −0. Total · 3 files · +2.5k / −1.0k chars.",
    );
  });
});

describe("handoff change-size records", () => {
  const pr = (number: number | null, state: string | null, changeSize?: unknown) =>
    ({
      number,
      url: null,
      state,
      ci: null,
      taskLink: null,
      ...(changeSize === undefined ? {} : { changeSize }),
    }) as KanbanPullRequest;
  const kanban = (...pullRequests: ReturnType<typeof pr>[]) => ({
    repositories: [
      { name: "r", baseBranch: "main", featureBranch: "f", deployTarget: null, pullRequests },
    ],
  });

  it.each([
    ["merged with a record", [pr(7, "MERGED", size)], [7]],
    ["lower-case merged", [pr(7, "merged", size)], [7]],
    ["open with a record", [pr(7, "OPEN", size)], []],
    ["merged without a record", [pr(7, "MERGED")], []],
    ["merged with an unreadable record", [pr(7, "MERGED", { schemaVersion: 2 })], []],
    ["merged without a number", [pr(null, "MERGED", size)], []],
    ["two merged in order", [pr(8, "MERGED", size), pr(9, "MERGED", size)], [8, 9]],
  ] as const)("selects %s", (_, pullRequests, numbers) => {
    expect(recordedHandoffChangeSizes(kanban(...pullRequests)).map(({ number }) => number)).toEqual(
      numbers,
    );
  });

  it("finds the session task's Kanban record by exact path", () => {
    const record = kanban(pr(7, "MERGED", size));
    const summary = { epics: [{ tasks: [{ path: "/w/T1" }, { path: "/w/T2", kanban: record }] }] };
    expect(findTaskKanban(summary, "/w/T2")).toBe(record);
    expect(findTaskKanban(summary, "/w/T1")).toBeNull();
    expect(findTaskKanban(summary, null)).toBeNull();
    expect(recordedHandoffChangeSizes(null)).toEqual([]);
  });

  it.each([
    ["no fence", "", null, true],
    [
      "a legacy fence",
      `\n\`\`\`pivan-change-size\n${JSON.stringify([{ number: 4, changeSize: size }])}\n\`\`\``,
      [4],
      true,
    ],
  ] as const)("parses a Done handoff with %s", (_, tail, numbers, done) => {
    const lines = `## Task handoff <!-- pivan-task-handoff: done -->\nDone.${tail}`.split("\n");
    const parsed = parsePiTaskHandoff(lines, 0)!;
    expect(parsed.done).toBe(done);
    expect(parsed.text).toBe("Done.");
    expect(parsed.embeddedChangeSizes?.map(({ number }) => number) ?? null).toEqual(numbers);
  });
});
