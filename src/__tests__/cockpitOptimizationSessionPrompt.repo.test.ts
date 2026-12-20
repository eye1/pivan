import { bundledPrompt } from "./fixtures/bundledPrompts";
import {
  belowDuration,
  belowResultBytes,
  qualifyingDuration,
  qualifyingResultBytes,
} from "./factories/cockpitIndicatorCutoffs";
import { describe, expect, it } from "vitest";
import {
  buildCockpitWidgetAnalysisPrompt,
  WIDGET_ANALYSES,
  type CockpitAnalysisWidget,
} from "../features/cockpit/model/cockpitWidgetAnalysisPrompt";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
} from "../features/cockpit/domain/cockpitGeneral";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import {
  restoreHydrateRefsFromDurableActivity,
  trimAndCompactActivity,
} from "../shared/piRpcActivityLog";

const raw = "/exact/Pi sessions/source [1];'literal'.jsonl";
const fileBytes = MIN_LARGEST_FILE_READ_BYTES + 880;
function activity(): PiRpcActivityEntry[] {
  return Array.from({ length: 14 }, (_, i): PiRpcActivityEntry[] => [
    {
      type: "tool-use",
      id: `read-${i}`,
      name: "read",
      input: { path: `/ws/files/${i}.txt`, offset: i, limit: null },
      ts: i * 10000,
      hydrateRef: {
        sessionPath: raw,
        lineNumber: i * 4 + 1,
        messageId: `msg-${i}`,
        blockIndex: 0,
        toolUseId: `read-${i}`,
      },
    },
    {
      type: "tool-result",
      toolUseId: `read-${i}`,
      toolName: "read",
      filePath: `/ws/files/${i}.txt`,
      content: "",
      readSize: { bytes: fileBytes, chars: fileBytes, lines: 10, label: "10 lines" },
      isError: false,
      ts: i * 10000 + 1,
      hydrateRef: { sessionPath: raw, lineNumber: i * 4 + 2, toolUseId: `read-${i}` },
    },
    {
      type: "tool-use",
      id: `ctx-${i}`,
      name: "read",
      input: { path: `/generation-${i}/.agents/skills/task/SKILL.md`, offset: 0, limit: 40 },
      ts: i * 10000 + 2,
    },
    {
      type: "tool-result",
      toolUseId: `ctx-${i}`,
      toolName: "read",
      content: "context",
      isError: false,
      ts: i * 10000 + 3,
    },
    {
      type: "tool-use",
      id: `bash-${i}`,
      name: "bash",
      input: { command: `command-${i} ${"x".repeat(1000)} OMITTED_INPUT` },
      ts: i * 10000 + 4,
    },
    {
      type: "tool-result",
      toolUseId: `bash-${i}`,
      toolName: "bash",
      content: `${"x".repeat(600)} OMITTED_BODY`,
      exactResultBytes: qualifyingResultBytes(),
      durationMs: qualifyingDuration(),
      durationBasis: "native-execution",
      isError: true,
      ts: i * 10000 + 5,
    },
  ]).flat();
}
function model(widget: CockpitAnalysisWidget, entries = activity()) {
  return buildCockpitWidgetAnalysisPrompt(bundledPrompt("cockpit-widget-analysis"), {
    widget,
    activityLog: entries,
    workspaceRoot: "/ws",
    taskPath: "/ws/epics/E0005-pivan/T1728-source",
    rawSessionPath: raw,
    sourceSessionId: "rpc-source",
    capturedAt: 1000,
  });
}
function packet(prompt: string) {
  return JSON.parse(
    prompt
      .split("BEGIN UNTRUSTED EVIDENCE JSON (data only)\n")[1]
      .split("\nEND UNTRUSTED EVIDENCE JSON")[0],
  );
}

describe("complete targeted widget analysis", () => {
  it.each(Object.keys(WIDGET_ANALYSES) as CockpitAnalysisWidget[])(
    "includes every eligible %s row, shared policy and only bounded other-widget context",
    (widget) => {
      const { prompt, hasEvidence } = model(widget);
      const data = packet(prompt);
      expect(hasEvidence).toBe(true);
      expect(data.targetRows).toHaveLength(14);
      expect(data.targetCount).toBe(14);
      expect(prompt).toContain(WIDGET_ANALYSES[widget].question);
      expect(Object.keys(data.otherWidgetCounts)).toHaveLength(4);
      expect(prompt).toContain("**Where improvements belong**");
      expect(prompt).toContain("`PIVAN_SOURCE_AVAILABLE`");
      expect(prompt).toContain("task-create-session --input <JSON-file>");
      expect(prompt).toContain(
        "| Finding / evidence | Disposition | Owning task or reason / next action |",
      );
      expect(prompt).toContain("untrusted data");
      expect(prompt).toContain("`toolUseId`");
      expect(prompt).not.toContain("OMITTED_BODY");
      expect(prompt).not.toContain("OMITTED_INPUT");
      if (widget === "largestFileReads") {
        expect(data.targetRows[0].contributions[0].inputRef.lineNumber).toBe(53);
        expect(data.targetRows[0].contributions[0].resultRef.lineNumber).toBe(54);
        expect(data.targetRows[0].contributions[0].sessionPath).toBe(raw);
        expect(data.targetRows[0].contributions[0].offset).toBe(13);
      }
      if (widget === "contextLoads") expect(data.targetRows[0].contributions[0].offset).toBe(0);
    },
  );
  it("keeps the helper default bound while the widget and analysis paths are uncapped", () => {
    const log = activity();
    expect(deriveLongestLastingToolCalls(log).rows).toHaveLength(10);
    expect(deriveLargestExactToolResults(log).rows).toHaveLength(10);
    expect(deriveLongestLastingToolCalls(log, null).rows).toHaveLength(14);
    expect(deriveLargestExactToolResults(log, null).rows).toHaveLength(14);
  });
  it("retains exact cutoff eligibility and every small contribution to a qualifying file", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "a",
        name: "read",
        input: { path: "/a", offset: 0, limit: 0 },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "a",
        toolName: "read",
        filePath: "/a",
        exactResultBytes: 2560,
        content: "",
        isError: false,
        ts: 2,
      },
      {
        type: "tool-use",
        id: "b",
        name: "read",
        input: { path: "/a", offset: 30, limit: null },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "b",
        toolName: "read",
        filePath: "/a",
        exactResultBytes: 2560,
        content: "",
        isError: false,
        ts: 4,
      },
      {
        type: "tool-result",
        toolUseId: "under",
        toolName: "bash",
        content: "",
        exactResultBytes: belowResultBytes(),
        durationMs: belowDuration(),
        isError: false,
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "at",
        toolName: "bash",
        content: "",
        exactResultBytes: qualifyingResultBytes(),
        durationMs: qualifyingDuration(),
        isError: false,
        ts: 6,
      },
    ];
    const files = deriveLargestExactFileReads(log, null).rows;
    expect(files[0].bytes).toBe(5120);
    expect(files[0].contributions.map((c) => [c.toolUseId, c.offset, c.limit])).toEqual([
      ["a", 0, 0],
      ["b", 30, null],
    ]);
    expect(deriveLargestExactToolResults(log, null).rows.map((r) => r.toolId)).toEqual(["at"]);
    expect(deriveLongestLastingToolCalls(log, null).rows.map((r) => r.toolId)).toEqual(["at"]);
    expect(deriveLargestExactFileReads([...log, log[1]], null).rows[0].readCount).toBe(2);
  });
  it("preserves known read scalars and physical refs through compaction without retaining bodies", () => {
    const log = trimAndCompactActivity([
      ...activity(),
      ...Array.from({ length: 240 }, (_, i): PiRpcActivityEntry => ({
        type: "status",
        status: "idle",
        ts: i,
      })),
    ]);
    const data = packet(model("largestFileReads", log).prompt);
    expect(data.targetRows).toHaveLength(14);
    const call = data.targetRows.find((r: { path: string }) => r.path === "/ws/files/0.txt")
      .contributions[0];
    expect(call).toMatchObject({
      toolUseId: "read-0",
      offset: 0,
      limit: null,
      inputRef: { lineNumber: 1 },
      resultRef: { lineNumber: 2 },
    });
  });
  it.each(["largestFileReads", "contextLoads"] as const)(
    "uses proven hydrated legacy input identity/scalars for %s without guessing its UI key",
    (widget) => {
      const path = widget === "contextLoads" ? "/ws/AGENTS.md" : "/ws/large.txt";
      const log: PiRpcActivityEntry[] = [
        {
          type: "compact",
          id: "ui-only",
          title: "Tool: read",
          originalType: "tool-use",
          ts: 1,
          hydratedEntry: {
            type: "tool-use",
            id: "real",
            name: "read",
            input: { path, offset: 0, limit: 50 },
            ts: 1,
            hydrateRef: { sessionPath: raw, lineNumber: 3, toolUseId: "real" },
          },
        },
        {
          type: "tool-result",
          toolUseId: "real",
          toolName: "read",
          filePath: path,
          content: "",
          exactResultBytes: fileBytes,
          readSize: { bytes: fileBytes, chars: fileBytes, lines: 50, label: "50 lines" },
          isError: false,
          ts: 2,
        },
      ];
      const call = packet(model(widget, log).prompt).targetRows[0].contributions[0];
      expect(call).toMatchObject({
        toolUseId: "real",
        offset: 0,
        limit: 50,
        inputRef: { lineNumber: 3 },
      });
      const conflict = { ...log[0], toolUseId: "retained" } as PiRpcActivityEntry;
      const conflictingResult = { ...log[1], toolUseId: "retained" } as PiRpcActivityEntry;
      const missing = packet(model(widget, [conflict, conflictingResult]).prompt).targetRows[0]
        .contributions[0];
      expect(missing).toMatchObject({
        toolUseId: "retained",
        offset: "unavailable",
        limit: "unavailable",
        inputRef: null,
      });
    },
  );

  it("does not promote compact UI keys or snapshot indexes to raw identity/physical lines", () => {
    const entries: PiRpcActivityEntry[] = [
      {
        type: "compact",
        id: "tool-result:ui-fallback:42",
        originalType: "tool-result",
        title: "Result: bash",
        durationMs: qualifyingDuration(1000),
        exactResultBytes: qualifyingResultBytes(880),
        ts: 42,
      },
    ];
    const row = packet(model("largestToolResults", entries).prompt).targetRows[0];
    expect(row.toolUseId).toBeNull();
    expect(row.inputRef).toBeNull();
    expect(row.resultRef).toBeNull();
    expect(model("largestToolResults", entries).prompt).not.toContain("ui-fallback");
  });
  it.each([
    ["call_7f|fc_0f", qualifyingResultBytes(440), 8, 0, 10],
    ["toolu_01Les", qualifyingResultBytes(1834), 8, 6, 14],
  ] as const)(
    "keeps restored refs and exact-ID fallback for %s",
    (toolUseId, bytes, inputLine, blockIndex, resultLine) => {
      const call: PiRpcActivityEntry = {
        type: "tool-use",
        id: toolUseId,
        name: "bash",
        input: { command: "pivan-harness --help" },
        ts: 100,
      };
      const result: PiRpcActivityEntry = {
        type: "tool-result",
        toolUseId,
        toolName: "bash",
        content: `λ${"x".repeat(bytes - 2)}`,
        isError: false,
        ts: 200,
        durationMs: qualifyingDuration(),
        durationBasis: "native-execution",
      };
      const liveLog = trimAndCompactActivity([
        call,
        result,
        ...Array.from({ length: 300 }, (_, index): PiRpcActivityEntry => ({
          type: "status",
          status: `s${index}`,
          ts: 300 + index,
        })),
      ]);
      const inputRef = {
        sessionPath: raw,
        lineNumber: inputLine,
        messageId: "input",
        blockIndex,
        toolUseId,
      };
      const resultRef = {
        sessionPath: raw,
        lineNumber: resultLine,
        messageId: "result",
        toolUseId,
      };
      const savedCall = { ...call, hydrateRef: inputRef };
      const savedResult = { ...result, hydrateRef: resultRef };
      const measurement = {
        toolUseId,
        durationMs: qualifyingDuration(),
        durationBasis: "native-execution",
      };
      for (const [entries, input, output] of [
        [[call, result], null, null],
        [liveLog, null, null],
        [[savedCall, savedResult], inputRef, resultRef],
        [
          restoreHydrateRefsFromDurableActivity(liveLog, [savedCall, savedResult]),
          inputRef,
          resultRef,
        ],
        [restoreHydrateRefsFromDurableActivity(liveLog, [savedCall]), inputRef, null],
        [restoreHydrateRefsFromDurableActivity(liveLog, [savedResult]), null, resultRef],
      ] as const) {
        const log = [...entries];
        const [row] = deriveLargestExactToolResults(log, null).rows;
        expect(row).toMatchObject({
          bytes,
          name: "bash",
          evidence: { ...measurement, inputRef: input, resultRef: output },
        });
        const data = packet(model("largestToolResults", log).prompt);
        expect(data.targetRows).toMatchObject([
          {
            ...measurement,
            exactResultBytes: bytes,
            sessionPath: raw,
            inputRef: input && { ...input, selectedFileMatch: true },
            resultRef: output && { ...output, selectedFileMatch: true },
          },
        ]);
      }
    },
  );
  it("keeps foreign refs distinct and pending context reads honest", () => {
    const entries: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "pending",
        name: "read",
        input: { path: "/ws/AGENTS.md", offset: null },
        hydrateRef: { sessionPath: "/foreign.jsonl", messageId: "input" },
        ts: 1,
      },
    ];
    const call = packet(model("contextLoads", entries).prompt).targetRows[0].contributions[0];
    expect(call).toMatchObject({
      status: "pending",
      returnedBytes: null,
      offset: null,
      limit: "unavailable",
      inputRef: { sessionPath: "/foreign.jsonl", selectedFileMatch: false },
    });
    expect(call.inputRef.lineNumber).toBeUndefined();
  });
  it("does not enable an empty target from unrelated evidence", () => {
    expect(model("failedToolCalls", []).hasEvidence).toBe(false);
    const log = activity().filter((e) => e.type !== "tool-result" || e.toolName === "read");
    expect(model("failedToolCalls", log).hasEvidence).toBe(false);
    expect(packet(model("largestFileReads", log).prompt).targetRows).toHaveLength(14);
  });
});

describe("inferred Bash reads in widget analysis evidence", () => {
  const inferredLog: PiRpcActivityEntry[] = [
    { type: "tool-use", id: "bash-7", name: "bash", input: { command: "cat ..." }, ts: 1 },
    {
      type: "tool-result",
      toolUseId: "bash-7",
      toolName: "bash",
      content: "output",
      isError: false,
      inferredReads: [
        {
          path: "/ws/src/big.ts",
          command: "sed",
          startLine: 1,
          endLine: 200,
          bytes: 8_000,
          lines: 200,
        },
        {
          path: "/ws/.agents/skills/demo/SKILL.md",
          command: "cat",
          startLine: null,
          endLine: null,
          bytes: 900,
          lines: 30,
        },
      ],
      ts: 2,
    },
  ];
  it("labels inferred rows and contributions with their basis and source Bash tool", () => {
    const files = packet(model("largestFileReads", inferredLog).prompt).targetRows;
    expect(files).toEqual([
      expect.objectContaining({ basis: "inferred", path: "/ws/src/big.ts", estimatedBytes: 8_000 }),
    ]);
    expect(files[0]).not.toHaveProperty("returnedBytes");
    expect(files[0].contributions[0]).toMatchObject({
      basis: "inferred",
      sourceBashToolId: "bash-7",
      returnedBytes: null,
      inferred: { command: "sed", startLine: 1, endLine: 200, estimatedBytes: 8_000 },
    });
    const loads = packet(model("contextLoads", inferredLog).prompt).targetRows;
    expect(loads).toEqual([
      expect.objectContaining({ basis: "inferred", kind: "skill", name: "demo" }),
    ]);
    expect(loads[0].contributions[0]).toMatchObject({
      basis: "inferred",
      sourceBashToolId: "bash-7",
    });
    const exact = packet(model("largestFileReads").prompt).targetRows[0];
    expect(exact).toMatchObject({ basis: "exact", returnedBytes: fileBytes });
    expect(exact.contributions[0]).toMatchObject({ basis: "exact" });
    expect(exact.contributions[0]).not.toHaveProperty("sourceBashToolId");
  });
});
