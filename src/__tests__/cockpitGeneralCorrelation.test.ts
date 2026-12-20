import { describe, expect, it } from "vitest";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
} from "../features/cockpit/domain/cockpitGeneral";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { qualifyingDuration, qualifyingResultBytes } from "./factories/cockpitIndicatorCutoffs";

type ToolUse = Extract<PiRpcActivityEntry, { type: "tool-use" }>;
type Result = Extract<PiRpcActivityEntry, { type: "tool-result" }>;
type Compact = Extract<PiRpcActivityEntry, { type: "compact" }>;

const use = (overrides: Partial<ToolUse> = {}): ToolUse => ({
  type: "tool-use",
  id: "call",
  name: "bash",
  input: { command: "full command" },
  ts: 3_000,
  startedAt: 1_000,
  ...overrides,
});
const result = (overrides: Partial<Result> = {}): Result => ({
  type: "tool-result",
  toolUseId: "call",
  content: "ok",
  exactResultBytes: qualifyingResultBytes(),
  isError: false,
  ts: qualifyingDuration(1_000),
  ...overrides,
});
const compact = (overrides: Partial<Compact> = {}): Compact => ({
  type: "compact",
  id: "compact-call",
  originalType: "tool-result",
  title: "Result: compact-name",
  meta: "retained",
  exactResultBytes: qualifyingResultBytes(880),
  durationMs: qualifyingDuration(1_000),
  ts: 11_000,
  ...overrides,
});
const streaming = (
  partialArgs = '{"command":"stream command"}',
  ts = 2_000,
): PiRpcActivityEntry => ({
  type: "tool-call-streaming",
  id: "call",
  name: "bash",
  partialArgs,
  ts,
  startedAt: 500,
});

function models(log: PiRpcActivityEntry[]) {
  return {
    durations: deriveLongestLastingToolCalls(log),
    results: deriveLargestExactToolResults(log),
    reads: deriveLargestExactFileReads(log),
  };
}

function correlation(log: PiRpcActivityEntry[]) {
  const { durations, results, reads } = models(log);
  const toolRows = (rows: Array<(typeof durations.rows)[number] | (typeof results.rows)[number]>) =>
    rows.map(({ id, ts, toolId, name, inputSummary, inputDetail, filePath }) => ({
      id: id.replace(`:${ts}`, ":<timestamp>"),
      toolId,
      name,
      inputSummary,
      inputDetail,
      filePath,
    }));
  return {
    durations: toolRows(durations.rows),
    results: toolRows(results.rows),
    reads: reads.rows.map(({ filePath, readCount, contributions }) => ({
      filePath,
      readCount,
      contributions: contributions.map(({ toolUseId }) => toolUseId),
    })),
  };
}

describe("General correlation compatibility", () => {
  const cases: { name: string; log: PiRpcActivityEntry[] }[] = [
    {
      name: "only prior inputs are visible, and full uses retain startedAt for duration",
      log: [result(), use(), result({ ts: 12_000 })],
    },
    {
      name: "null is defined, compact cannot replace it, and later undefined full input falls back to latest streaming",
      log: [
        streaming(),
        use({ input: null }),
        compact({ originalType: "tool-use", toolUseId: "call", detail: "ignored compact" }),
        result(),
        streaming('{"command":"latest stream"}', 4_000),
        use({ input: undefined, ts: 5_000 }),
        result({ ts: 12_000 }),
      ],
    },
    {
      name: "compact replacement retains trimmed bounded details but cannot infer compact result duration",
      log: [
        use({ input: undefined }),
        compact({ originalType: "tool-use", toolUseId: "call", detail: "old detail" }),
        compact({
          originalType: "tool-use",
          toolUseId: "call",
          detail: `  ${"command ".repeat(3)}  `,
          ts: 2_000,
        }),
        result(),
        compact({ toolUseId: "call", durationMs: undefined }),
      ],
    },
    {
      name: "compact hydration supplies an absent ID but an empty explicit ID prevents lookup",
      log: [
        use(),
        compact({ id: "hydrated", hydratedEntry: result() }),
        compact({ id: "empty-id", toolUseId: "", hydratedEntry: result() }),
        compact({ id: "wrong-hydration", hydratedEntry: use() }),
      ],
    },
    {
      name: "empty full IDs correlate while empty compact uses and unrelated entries do not",
      log: [
        use({ id: "" }),
        compact({ originalType: "tool-use", toolUseId: "", detail: "ignored" }),
        { type: "text", delta: "unrelated", ts: 4_000 },
        result({ toolUseId: "" }),
        compact({ toolUseId: "missing" }),
      ],
    },
    {
      name: "read path correlation remains chronological with repeated reads aggregated",
      log: [
        result({ toolName: "read" }),
        use({ name: "read", input: { path: "/ws/src/correlation.ts" } }),
        result(),
        compact({ hydratedEntry: result(), exactResultBytes: 5_000 }),
        result({ isError: true, ts: 13_000 }),
      ],
    },
    {
      name: "compact naming and read exclusions remain metric specific",
      log: [
        use({ name: "custom-tool" }),
        compact({ toolUseId: "call" }),
        compact({ id: "compact-read", toolUseId: "call", toolName: "read" }),
      ],
    },
    {
      name: "invalid full start time is not normalized and retained compact duration wins",
      log: [
        use({ startedAt: Number.NaN }),
        result(),
        compact({ toolUseId: "call", hydratedEntry: result({ durationMs: 25_000 }) }),
      ],
    },
  ];

  it.each(cases)("$name", ({ log }) => {
    expect(correlation(log)).toMatchSnapshot();
  });

  it("does not retain correlation across invocations or retroactively mutate prior rows", () => {
    const log = [use(), result({ ts: qualifyingDuration(1_000) })];
    const first = models(log);
    expect(first.durations.rows[0].durationMs).toBe(qualifyingDuration());
    expect(first.results.rows[0].input).toEqual({ command: "full command" });
    models([use({ input: { command: "replacement" } })]);
    expect(models(log)).toEqual(first);
    expect(models([result()]).durations.rows).toEqual([]);
    expect(models([result()]).results.rows[0].input).toBeUndefined();
  });
});
