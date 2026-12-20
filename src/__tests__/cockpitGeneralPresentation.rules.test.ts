import { describe, expect, it } from "vitest";
import {
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
} from "../features/cockpit/domain/cockpitGeneral";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import {
  expectedDurationLabel,
  expectedSizeLabel,
  qualifyingDuration,
  qualifyingResultBytes,
} from "./factories/cockpitIndicatorCutoffs";

type Result = Extract<PiRpcActivityEntry, { type: "tool-result" }>;
type Compact = Extract<PiRpcActivityEntry, { type: "compact" }>;
const result = (extra: Partial<Result> = {}): Result => ({
  type: "tool-result",
  toolUseId: "call:/1",
  content: "output",
  exactResultBytes: qualifyingResultBytes(),
  durationMs: qualifyingDuration(),
  isError: false,
  ts: 9000,
  ...extra,
});
const compact = (extra: Partial<Compact> = {}): Compact => ({
  type: "compact",
  id: "tool-result:call:/1",
  originalType: "tool-result",
  title: "Result: retained",
  exactResultBytes: qualifyingResultBytes(),
  durationMs: qualifyingDuration(),
  ts: 9000,
  ...extra,
});
const use: PiRpcActivityEntry = {
  type: "tool-use",
  id: "call:/1",
  name: "correlated",
  input: { path: "/input", command: "command" },
  ts: 1000,
};

function expectRows(log: PiRpcActivityEntry[], size: object, duration = size) {
  const entry = log[log.length - 1];
  const prefix = entry.type === "compact" ? "compact-" : "";
  const key = entry.type === "compact" ? entry.id : "call:/1";
  const evidence = {
    ...(entry.type === "compact" &&
    entry.toolUseId &&
    entry.hydratedEntry?.type === "tool-result" &&
    entry.hydratedEntry.toolUseId !== entry.toolUseId
      ? { conflictingHydration: { toolUseId: entry.hydratedEntry.toolUseId, reference: null } }
      : {}),
    exactResultBytes: qualifyingResultBytes(),
    durationMs: qualifyingDuration(),
    durationBasis: "observed",
    inputRef: null,
    resultRef: null,
    toolUseId:
      entry.type === "compact"
        ? (entry.toolUseId ??
          (entry.hydratedEntry?.type === "tool-result" ? entry.hydratedEntry.toolUseId : null))
        : "call:/1",
  };
  expect(deriveLargestExactToolResults(log)).toEqual({
    rows: [
      {
        ...size,
        evidence,
        id: `${prefix}tool-result:${key}:9000`,
        bytes: qualifyingResultBytes(),
        sizeLabel: expectedSizeLabel(qualifyingResultBytes()),
      },
    ],
    completedResultCount: 1,
    exactResultCount: 1,
    unavailableResultCount: 0,
    totalExactBytes: qualifyingResultBytes(),
    totalExactSizeLabel: expectedSizeLabel(qualifyingResultBytes()),
    belowThresholdExactResultCount: 0,
  });
  expect(deriveLongestLastingToolCalls(log)).toEqual({
    rows: [
      {
        ...duration,
        evidence,
        id: `${prefix}tool-duration:${key}:9000`,
        durationMs: qualifyingDuration(),
        durationLabel: expectedDurationLabel(qualifyingDuration()),
        durationBasis: "observed",
      },
    ],
    eligibleDurationCount: 1,
    belowThresholdDurationCount: 0,
  });
}

const fullPresentation = {
  toolId: "call:/1",
  name: "correlated",
  kind: "file",
  input: use.input,
  inputSummary: "/input",
  inputDetail: "command",
  filePath: "/input",
  isError: false,
  status: "done",
  preview: "output",
  detail: "Result preview:\noutput",
  ts: 9000,
};

describe("General result presentation compatibility", () => {
  it("keeps full result path/name precedence separate from correlated input summary", () => {
    expectRows([use, result({ toolName: "bash", filePath: "/result", isError: true })], {
      ...fullPresentation,
      name: "bash",
      kind: "shell",
      filePath: "/result",
      isError: true,
      status: "error",
    });
    expectRows([use, result()], fullPresentation);
  });

  it.each([undefined, null])("preserves result-only/nullable input presentation: %s", (input) => {
    const log = input === undefined ? [] : [{ ...use, input }];
    expectRows([...log, result({ toolName: "custom", content: "", resultMeta: "metadata" })], {
      ...fullPresentation,
      name: "custom",
      kind: "tool",
      input,
      inputSummary: input === undefined ? "input unavailable" : "{}",
      inputDetail: input === undefined ? "Input unavailable for this compacted result." : "{}",
      filePath: null,
      preview: "metadata",
      detail: "metadata\n\nResult preview:\nmetadata",
    });
  });

  it("keeps compact name policy divergent while sharing retained path/error presentation", () => {
    const presentation = {
      ...fullPresentation,
      name: "retained",
      filePath: "/retained",
      inputSummary: "/retained",
      isError: true,
      status: "error",
      preview: "detail",
      detail: "result meta\n\nmeta\n\ndetail",
    };
    expectRows(
      [
        use,
        compact({
          toolUseId: "call:/1",
          filePath: "/retained",
          isError: true,
          detail: "detail",
          resultMeta: "result meta",
          meta: "meta",
        }),
      ],
      presentation,
      { ...presentation, name: "correlated" },
    );
  });

  it("uses hydrated presentation but retained identity, timestamp and measurements", () => {
    expectRows(
      [
        use,
        compact({
          toolUseId: "call:/1",
          toolName: "retained",
          filePath: "/retained",
          isError: true,
          hydratedEntry: result({
            toolUseId: "other",
            toolName: "bash",
            filePath: "/hydrated",
            ts: 1,
            exactResultBytes: 1,
            durationMs: 1,
          }),
        }),
      ],
      {
        ...fullPresentation,
        name: "bash",
        kind: "shell",
        filePath: "/hydrated",
        inputSummary: "/hydrated",
      },
    );
  });

  it("ignores wrong-kind hydration and preserves empty compact preview versus fallback detail", () => {
    const presentation = {
      ...fullPresentation,
      name: "tool",
      kind: "tool",
      input: undefined,
      filePath: null,
      inputSummary: "input unavailable",
      inputDetail: "Input unavailable for this compacted result.",
      preview: "",
      detail: "Compacted result; exact content unavailable.",
    };
    expectRows(
      [compact({ title: "unknown", hydratedEntry: use, detail: "", meta: "" })],
      presentation,
    );
  });

  it.each([false, true])("bounds Unicode input/output identically for hydrated=%s", (hydrated) => {
    const text = "界🙂".repeat(1000);
    const entry = result({ content: text });
    const log = [{ ...use, input: text }, hydrated ? compact({ hydratedEntry: entry }) : entry];
    const size = deriveLargestExactToolResults(log).rows[0];
    const duration = deriveLongestLastingToolCalls(log).rows[0];
    for (const row of [size, duration]) {
      expect(row.input).toBe(text);
      expect(row.inputSummary).toBe(`${text.slice(0, 120)}…`);
      expect(row.inputDetail).toBe(
        `${text.slice(0, 2000)}…\n\n[Detail preview truncated; exact byte totals remain available above.]`,
      );
      expect(row.preview).toBe(`${text.slice(0, 180)}…`);
      expect(row.detail).toBe(
        `Result preview:\n${text.slice(0, 2000)}…\n\nFull result body omitted from the General summary to keep Cockpit memory bounded.`,
      );
    }
  });
});
