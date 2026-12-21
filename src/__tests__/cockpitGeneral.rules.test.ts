import { describe, expect, it } from "vitest";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
  sortContextLoadsByReadSize,
} from "../features/cockpit/domain/cockpitGeneral";
import { MIN_LARGEST_FILE_READ_BYTES } from "../features/cockpit/domain/fileReadCutoff";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import {
  expectedDurationLabel,
  expectedSizeLabel,
  qualifyingDuration,
  qualifyingResultBytes,
} from "./factories/cockpitIndicatorCutoffs";

describe("sortContextLoadsByReadSize", () => {
  const read = (path: string, bytes: number | null, ts: number): PiRpcActivityEntry => ({
    type: "tool-result",
    toolUseId: `read-${ts}`,
    toolName: "read",
    filePath: path,
    content: "",
    isError: false,
    ...(bytes === null ? {} : { readSize: { lines: 1, chars: bytes, bytes, label: `${bytes} B` } }),
    ts,
  });
  it("preserves categories, stable ties, zero, partial/unavailable sizes without mutation or a cap", () => {
    const skill = "/ws/.agents/skills/repeated/SKILL.md";
    const command = "/ws/.agents/commands/single.md";
    const context = deriveAiSessionContext([
      read(skill, 700, 1),
      read(skill, 700, 2),
      read(command, 1200, 3),
      ...Array.from({ length: 10 }, (_, i) =>
        read(`/ws/epics/E0005-pivan/T${2000 + i}-fixture/plan.md`, 100, i + 4),
      ),
      read("/ws/AGENTS.md", 0, 14),
      read("/ws/.agents/commands/unknown.md", null, 15),
      read(command, null, 16),
      read("/ws/.agents/skills/unknown/SKILL.md", null, 17),
    ]);
    const original = structuredClone(context);
    context.contextLoads.forEach((row) => {
      Object.freeze(row.size);
      Object.freeze(row);
    });
    Object.freeze(context.contextLoads);
    const sorted = sortContextLoadsByReadSize(context.contextLoads);
    expect(sorted).toHaveLength(15);
    expect(sorted.slice(0, 2).map((row) => [row.path, row.size.bytes])).toEqual([
      [skill, 1400],
      [command, 1200],
    ]);
    expect(sorted[1].size.label).toBe("1.2 KB · 1 size unavailable");
    expect(sorted.slice(2, 12)).toEqual(
      original.contextLoads.filter((row) => row.kind === "pivan file"),
    );
    expect(sorted.slice(12).map((row) => row.size.label)).toEqual([
      "0 B",
      "size unavailable",
      "size unavailable",
    ]);
    expect(sorted.slice(-2)).toEqual(
      original.contextLoads.filter((row) => row.size.availableReads === 0),
    );
    expect(new Set(sorted)).toEqual(new Set(context.contextLoads));
    expect(context).toEqual(original);
  });
  it("sorts numeric bytes rather than rounded labels and handles empty/single input", () => {
    expect(sortContextLoadsByReadSize([])).toEqual([]);
    const context = deriveAiSessionContext([
      read("/ws/.agents/commands/larger.md", 1401, 1),
      read("/ws/.agents/commands/smaller.md", 1400, 2),
    ]);
    expect(context.contextLoads.map((row) => row.size.label)).toEqual(["1.4 KB", "1.4 KB"]);
    expect(sortContextLoadsByReadSize(context.contextLoads).map((row) => row.name)).toEqual([
      "larger",
      "smaller",
    ]);
    const single = context.contextLoads.slice(0, 1);
    expect(sortContextLoadsByReadSize(single)).toEqual(single);
    expect(sortContextLoadsByReadSize(single)).not.toBe(single);
  });
});

describe("deriveLongestLastingToolCalls", () => {
  it("ranks completed successful, failed, and read-equivalent calls by reliable duration", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "read-slow",
        name: "read",
        input: { path: "/ws/src/App.tsx" },
        ts: 1_000,
        startedAt: 500,
      },
      {
        type: "tool-result",
        toolUseId: "read-slow",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 1, bytes: 1, label: "1 line" },
        ts: qualifyingDuration(4_000) + 500,
      },
      {
        type: "tool-use",
        id: "failed-mid",
        name: "bash",
        input: { command: "npm test" },
        ts: 4_000,
      },
      {
        type: "tool-result",
        toolUseId: "failed-mid",
        toolName: "bash",
        content: "failed",
        isError: true,
        ts: qualifyingDuration(1_000) + 4_000,
      },
      {
        type: "tool-result",
        toolUseId: "retained-fast",
        toolName: "write",
        content: "ok",
        isError: false,
        durationMs: qualifyingDuration(500),
        ts: 7_000,
      },
    ];

    const result = deriveLongestLastingToolCalls(log);

    expect(result.eligibleDurationCount).toBe(3);
    expect(result.belowThresholdDurationCount).toBe(0);
    expect(result.rows.map((row) => [row.name, row.durationMs, row.status])).toEqual([
      ["read", qualifyingDuration(4_000), "done"],
      ["bash", qualifyingDuration(1_000), "error"],
      ["write", qualifyingDuration(500), "done"],
    ]);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        filePath: "/ws/src/App.tsx",
        durationLabel: expectedDurationLabel(qualifyingDuration(4_000)),
      }),
    );
  });

  it("excludes missing and invalid durations silently and keeps every qualifying row uncapped", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `tool-${index}`,
      toolName: "bash",
      content: "ok",
      isError: false,
      durationMs: qualifyingDuration(index),
      ts: index,
    }));
    log.push(
      {
        type: "tool-result",
        toolUseId: "missing",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 100,
      },
      {
        type: "tool-result",
        toolUseId: "negative",
        toolName: "bash",
        content: "ok",
        isError: false,
        durationMs: -1,
        ts: 101,
      },
    );

    const result = deriveLongestLastingToolCalls(log, null);

    expect(result.eligibleDurationCount).toBe(12);
    expect(result.belowThresholdDurationCount).toBe(0);
    expect(result.rows).toHaveLength(12);
    expect(result.rows[0]).toEqual(expect.objectContaining({ durationMs: qualifyingDuration(11) }));
    expect(result.rows.some((row) => row.id.includes("missing"))).toBe(false);
    expect(result.rows.some((row) => row.id.includes("negative"))).toBe(false);
  });

  it("cutoff contract: keeps duration denominators pre-threshold while excluding rows below 20s", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "slow", name: "bash", input: { command: "slow" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "slow",
        toolName: "bash",
        content: "slow",
        isError: false,
        durationMs: 20000,
        ts: 2,
      },
      { type: "tool-use", id: "fast", name: "read", input: { path: "/ws/fast.txt" }, ts: 3 },
      {
        type: "tool-result",
        toolUseId: "fast",
        toolName: "read",
        filePath: "/ws/fast.txt",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 1, bytes: 1, label: "1 line" },
        ts: 4,
      },
      { type: "tool-use", id: "borderline", name: "write", input: {}, ts: 5 },
      {
        type: "tool-result",
        toolUseId: "borderline",
        toolName: "write",
        content: "ok",
        isError: false,
        durationMs: 19999,
        ts: 6,
      },
    ];

    const result = deriveLongestLastingToolCalls(log);

    expect(result.eligibleDurationCount).toBe(3);
    expect(result.belowThresholdDurationCount).toBe(2);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].name).toBe("bash");
    expect(result.rows[0].durationMs).toBe(20000);
  });

  it("returns zero eligible and zero below-threshold when no completed durations exist", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "no-result", name: "bash", input: {}, ts: 1 },
    ];

    const result = deriveLongestLastingToolCalls(log);

    expect(result.eligibleDurationCount).toBe(0);
    expect(result.belowThresholdDurationCount).toBe(0);
    expect(result.rows).toHaveLength(0);
  });

  it("recovers compacted bash command detail for duration ranking", () => {
    const command = "npm run ci:local-full -- --dry-run";
    const olderToolUse: PiRpcActivityEntry = {
      type: "tool-use",
      id: "old-slow",
      name: "bash",
      input: { command },
      ts: 1,
    };
    const olderResult: PiRpcActivityEntry = {
      type: "tool-result",
      toolUseId: "old-slow",
      toolName: "bash",
      content: "slow output",
      isError: false,
      durationMs: qualifyingDuration(25_678),
      ts: 2,
    };
    const filler: PiRpcActivityEntry[] = Array.from({ length: 220 }, (_, index) => ({
      type: "text" as const,
      delta: `message ${index}`,
      ts: 3 + index,
    }));
    const compacted = trimAndCompactActivity([olderToolUse, olderResult, ...filler]);

    expect(compacted[0]).toMatchObject({ type: "compact", detail: command });
    const result = deriveLongestLastingToolCalls(compacted);

    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        name: "bash",
        inputSummary: command,
        inputDetail: command,
        durationMs: qualifyingDuration(25_678),
      }),
    );
    expect(result.rows[0].inputSummary).not.toBe("shell command");
  });

  it("keeps compacted tool-result duration metadata available for duration ranking", () => {
    const olderLongest = {
      type: "tool-result" as const,
      toolUseId: "old-slow",
      toolName: "bash",
      content: "slow output",
      isError: false,
      durationMs: qualifyingDuration(25_678),
      ts: 1,
    };
    const filler: PiRpcActivityEntry[] = Array.from({ length: 220 }, (_, index) => ({
      type: "text" as const,
      delta: `message ${index}`,
      ts: 2 + index,
    }));
    const compacted = trimAndCompactActivity([olderLongest, ...filler]);

    expect(compacted[0]).toMatchObject({ type: "compact", durationMs: qualifyingDuration(25_678) });
    const result = deriveLongestLastingToolCalls(compacted);

    expect(result.eligibleDurationCount).toBe(1);
    expect(result.belowThresholdDurationCount).toBe(0);
    expect(result.rows).toEqual([
      expect.objectContaining({
        name: "bash",
        durationMs: qualifyingDuration(25_678),
        durationLabel: expectedDurationLabel(qualifyingDuration(25_678)),
      }),
    ]);
  });
});

describe("deriveLargestExactToolResults", () => {
  it("ranks completed non-read tool results by exact retained bytes and excludes file reads", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "small", name: "bash", input: { command: "echo ok" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "small",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 2,
      },
      { type: "tool-use", id: "read", name: "read", input: { path: "/ws/large.md" }, ts: 3 },
      {
        type: "tool-result",
        toolUseId: "read",
        toolName: "read",
        filePath: "/ws/large.md",
        content: "",
        isError: false,
        readSize: { lines: 3, chars: 12, bytes: 1536, label: "3 lines · 12 chars · 1.5 KB" },
        resultMeta: "3 lines · 12 chars · 1.5 KB",
        ts: 4,
      },
      { type: "tool-use", id: "unknown", name: "read", input: { path: "/ws/no-size.md" }, ts: 5 },
      {
        type: "tool-result",
        toolUseId: "unknown",
        toolName: "read",
        filePath: "/ws/no-size.md",
        content: "",
        isError: false,
        resultMeta: "100 lines · 1000 chars · 99 KB",
        ts: 6,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.completedResultCount).toBe(1);
    expect(result.exactResultCount).toBe(1);
    expect(result.belowThresholdExactResultCount).toBe(1);
    expect(result.unavailableResultCount).toBe(0);
    expect(result.totalExactBytes).toBe(2);
    expect(result.totalExactSizeLabel).toBe("2 B");
    expect(result.rows.map((row) => row.name)).toEqual([]);
    expect(result.rows).toHaveLength(0);
  });

  it("uses streaming tool input for largest exact results when full tool-use is unavailable", () => {
    const command = 'ls "/Users/example/Library/Application Support"';
    const boundaryError =
      "Blocked by Pivan tool boundary: this tool call targets a broad or macOS app-data/privacy root.";
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "bash-boundary",
        name: "bash",
        partialArgs: JSON.stringify({ command }),
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "bash-boundary",
        toolName: "bash",
        content: boundaryError,
        isError: true,
        ts: 2,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.rows).toHaveLength(0);
    expect(result.exactResultCount).toBe(1);
    expect(result.belowThresholdExactResultCount).toBe(1);
    expect(result.unavailableResultCount).toBe(0);
    expect(result.completedResultCount).toBe(1);
  });

  it("keeps the top ten by default and includes compacted non-read results only when exact bytes remain", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `tool-${index}`,
      toolName: "bash",
      content: "x".repeat(qualifyingResultBytes(index)),
      isError: false,
      ts: index,
    }));
    log.push({
      type: "compact",
      id: "compact-sized",
      title: "Result: read",
      detail: "/ws/compacted.md",
      meta: "read result",
      originalType: "tool-result",
      ts: 20,
      toolUseId: "compact-sized",
      toolName: "read",
      filePath: "/ws/compacted.md",
      isError: false,
      readSize: { lines: 1, chars: 5120, bytes: 5120, label: "1 line · 5120 chars · 5 KB" },
    });
    log.push({
      type: "compact",
      id: "compact-exact",
      title: "Result: bash",
      detail: "history only",
      meta: "compacted",
      originalType: "tool-result",
      ts: 21,
      toolUseId: "compact-exact",
      toolName: "bash",
      isError: false,
      exactResultBytes: qualifyingResultBytes(),
    });
    log.push({
      type: "compact",
      id: "compact-unsized",
      title: "Result: bash",
      detail: "history only",
      meta: "999 KB",
      originalType: "tool-result",
      ts: 22,
      toolUseId: "compact-unsized",
      toolName: "bash",
      isError: false,
    });

    const result = deriveLargestExactToolResults(log);
    const uncapped = deriveLargestExactToolResults(log, null);

    expect(result.rows).toHaveLength(10);
    expect(uncapped.rows).toHaveLength(13);
    expect(result.exactResultCount).toBe(13);
    expect(result.belowThresholdExactResultCount).toBe(0);
    expect(result.totalExactBytes).toBeGreaterThan(0);
    expect(result.rows[0]).toEqual(expect.objectContaining({ bytes: qualifyingResultBytes(11) }));
    expect(result.rows.some((row) => row.id.includes("compact-sized"))).toBe(false);
    expect(uncapped.rows.some((row) => row.id.includes("compact-exact"))).toBe(true);
    expect(result.rows.some((row) => row.id.includes("compact-unsized"))).toBe(false);
    expect(result.unavailableResultCount).toBe(1);
  });

  it("recovers compacted bash command detail for largest exact results", () => {
    const command = "npm test -- --run src/__tests__/cockpitGeneral.rules.test.ts";
    const olderToolUse: PiRpcActivityEntry = {
      type: "tool-use",
      id: "old-largest",
      name: "bash",
      input: { command },
      ts: 1,
    };
    const olderResult: PiRpcActivityEntry = {
      type: "tool-result",
      toolUseId: "old-largest",
      toolName: "bash",
      content: "x".repeat(qualifyingResultBytes()),
      isError: false,
      ts: 2,
    };
    const filler: PiRpcActivityEntry[] = Array.from({ length: 220 }, (_, index) => ({
      type: "text" as const,
      delta: `message ${index}`,
      ts: 3 + index,
    }));
    const compacted = trimAndCompactActivity([olderToolUse, olderResult, ...filler]);

    expect(compacted[0]).toMatchObject({ type: "compact", detail: command });
    const result = deriveLargestExactToolResults(compacted);

    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        name: "bash",
        inputSummary: command,
        inputDetail: command,
        bytes: qualifyingResultBytes(),
      }),
    );
    expect(result.rows[0].inputDetail).not.toBe("shell command");
  });

  it("keeps full tool-use input ahead of streaming or compact fallbacks", () => {
    const fullCommand = "npm run ci:local-full";
    const compactCommand = "old compact command";
    const streamingCommand = "streaming command";
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "same-tool",
        name: "bash",
        partialArgs: JSON.stringify({ command: streamingCommand }),
        ts: 1,
      },
      {
        type: "tool-use",
        id: "same-tool",
        name: "bash",
        input: { command: fullCommand },
        ts: 2,
      },
      {
        type: "compact",
        id: "tool-use:same-tool",
        title: "Tool: bash",
        detail: compactCommand,
        meta: "input 99 chars",
        originalType: "tool-use",
        ts: 3,
        toolUseId: "same-tool",
        toolName: "bash",
      },
      {
        type: "tool-result",
        toolUseId: "same-tool",
        toolName: "bash",
        content: "x".repeat(qualifyingResultBytes()),
        isError: false,
        ts: 4,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.rows[0].inputSummary).toBe(fullCommand);
    expect(result.rows[0].inputDetail).toBe(fullCommand);
  });

  it("keeps streaming input ahead of compact fallbacks when full tool-use is unavailable", () => {
    const compactCommand = "old compact command";
    const streamingCommand = "streaming command";
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-call-streaming",
        id: "same-tool",
        name: "bash",
        partialArgs: JSON.stringify({ command: streamingCommand }),
        ts: 1,
      },
      {
        type: "compact",
        id: "tool-use:same-tool",
        title: "Tool: bash",
        detail: compactCommand,
        meta: "input 99 chars",
        originalType: "tool-use",
        ts: 2,
        toolUseId: "same-tool",
        toolName: "bash",
      },
      {
        type: "tool-result",
        toolUseId: "same-tool",
        toolName: "bash",
        content: "x".repeat(qualifyingResultBytes()),
        isError: false,
        ts: 3,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.rows[0].inputSummary).toBe(streamingCommand);
    expect(result.rows[0].inputDetail).toBe(streamingCommand);
  });

  it("keeps session-wide top results after older non-read activity compacts", () => {
    const olderLargest = {
      type: "tool-result" as const,
      toolUseId: "old-largest",
      toolName: "bash",
      content: "x".repeat(qualifyingResultBytes()),
      isError: false,
      ts: 1,
    };
    const recentResults: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `recent-${index}`,
      toolName: "bash",
      content: "x".repeat(qualifyingResultBytes(index)),
      isError: false,
      ts: 200 + index,
    }));
    const filler: PiRpcActivityEntry[] = Array.from({ length: 200 }, (_, index) => ({
      type: "text" as const,
      delta: `message ${index}`,
      ts: 2 + index,
    }));

    const compacted = trimAndCompactActivity([olderLargest, ...filler, ...recentResults]);
    const result = deriveLargestExactToolResults(compacted);

    expect(compacted[0]).toMatchObject({
      type: "compact",
      exactResultBytes: qualifyingResultBytes(),
    });
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        name: "bash",
        bytes: qualifyingResultBytes(11),
        preview: expect.any(String),
      }),
    );
    expect(result.rows).toHaveLength(10);
    expect(result.exactResultCount).toBe(13);
    expect(result.belowThresholdExactResultCount).toBe(0);
  });

  it("keeps General largest result details bounded instead of duplicating full bodies", () => {
    const largeBody = `${"x".repeat(qualifyingResultBytes(880))}UNRETAINED_TAIL`;
    const largeInput = { payload: "y".repeat(6_000) };
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "large", name: "custom_tool", input: largeInput, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "large",
        toolName: "custom_tool",
        content: largeBody,
        exactResultBytes: largeBody.length,
        isError: false,
        ts: 2,
      },
    ];

    const result = deriveLargestExactToolResults(log);
    const row = result.rows[0];

    expect(row.bytes).toBe(largeBody.length);
    expect(row.preview.length).toBeLessThanOrEqual(181);
    expect(row.detail.length).toBeLessThan(2_300);
    expect(row.detail).not.toContain("UNRETAINED_TAIL");
    expect(row.inputDetail.length).toBeLessThan(2_300);
    expect(row.inputDetail).toContain("Detail preview truncated");
  });

  it("excludes read tool results from Largest tool results", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "read-call",
        name: "read",
        input: { path: "/ws/large.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "read-call",
        toolName: "read",
        filePath: "/ws/large.md",
        content: "",
        isError: false,
        readSize: { lines: 10, chars: 5000, bytes: 5000, label: "10 lines · 5000 chars · 5 KB" },
        ts: 2,
      },
      {
        type: "tool-use",
        id: "bash-1",
        name: "bash",
        input: { command: "echo hello" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "bash-1",
        toolName: "bash",
        content: "x".repeat(qualifyingResultBytes()),
        isError: false,
        ts: 4,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.rows.map((row) => row.name)).toEqual(["bash"]);
    expect(result.completedResultCount).toBe(1);
    expect(result.exactResultCount).toBe(1);
    expect(result.belowThresholdExactResultCount).toBe(0);
  });

  it("cutoff contract: keeps exact-result totals pre-threshold while excluding rows below 5 KB", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "large",
        toolName: "bash",
        content: "x".repeat(5120),
        isError: false,
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "borderline",
        toolName: "write",
        content: "x".repeat(5119),
        isError: false,
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "tiny",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "unavailable",
        toolName: "bash",
        content: "",
        isError: false,
        resultMeta: "999 KB",
        ts: 4,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.completedResultCount).toBe(4);
    expect(result.exactResultCount).toBe(3);
    expect(result.belowThresholdExactResultCount).toBe(2);
    expect(result.unavailableResultCount).toBe(1);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0].bytes).toBe(5120);
    expect(result.totalExactBytes).toBe(10241);
    expect(result.totalExactSizeLabel).toBe("10 KB");
  });

  it("still includes non-read custom tools in Largest tool results", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "custom-shell",
        name: "custom_shell",
        input: { command: "find . -name '*.ts'" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "custom-shell",
        toolName: "custom_shell",
        content: "x".repeat(qualifyingResultBytes()),
        isError: false,
        ts: 2,
      },
      {
        type: "tool-use",
        id: "custom-grep",
        name: "custom_grep",
        input: { pattern: "TODO" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "custom-grep",
        toolName: "custom_grep",
        content: "x".repeat(qualifyingResultBytes()),
        isError: false,
        ts: 4,
      },
      {
        type: "tool-use",
        id: "read-call",
        name: "read",
        input: { path: "/ws/readme.md" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "read-call",
        toolName: "read",
        filePath: "/ws/readme.md",
        content: "",
        isError: false,
        readSize: { lines: 5, chars: 100, bytes: 2000, label: "5 lines · 100 chars · 2 KB" },
        ts: 6,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    expect(result.rows.some((row) => row.name === "custom_shell")).toBe(true);
    expect(result.rows.some((row) => row.name === "custom_grep")).toBe(true);
    expect(result.rows.some((row) => row.name === "read")).toBe(false);
    expect(result.completedResultCount).toBe(2);
    expect(result.exactResultCount).toBe(2);
  });
});

describe("deriveLargestExactFileReads", () => {
  it.each([0, 1, 10, 12, 40])(
    "returns all %i qualifying files in uncapped mode without mutating input",
    (count) => {
      const log: PiRpcActivityEntry[] = Array.from({ length: count }, (_, index) => ({
        type: "tool-result",
        toolUseId: `read-${index}`,
        toolName: "read",
        filePath: `/ws/src/file-${index}.ts`,
        content: "",
        isError: false,
        exactResultBytes: MIN_LARGEST_FILE_READ_BYTES,
        ts: index,
      }));
      const original = structuredClone(log);
      expect(deriveLargestExactFileReads(log, null).rows).toHaveLength(count);
      expect(log).toEqual(original);
    },
  );

  it("keeps the inclusive aggregate threshold and pre-threshold totals in uncapped mode", () => {
    const sizes = [5120, 5119, 2560, 2560, 5121, 5000];
    const log: PiRpcActivityEntry[] = sizes.map((bytes, index) => ({
      type: "tool-result",
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath: index === 2 || index === 3 ? "/ws/repeated.ts" : `/ws/file-${index}.ts`,
      content: "",
      isError: false,
      exactResultBytes: bytes,
      ts: index,
    }));
    const result = deriveLargestExactFileReads(log, null);
    expect(
      result.rows.map(({ fileName, bytes, readCount }) => ({ fileName, bytes, readCount })),
    ).toEqual([
      { fileName: "file-4.ts", bytes: 5121, readCount: 1 },
      { fileName: "repeated.ts", bytes: 5120, readCount: 2 },
      { fileName: "file-0.ts", bytes: 5120, readCount: 1 },
    ]);
    expect(result.completedReadCount).toBe(6);
    expect(result.exactReadCount).toBe(5);
    expect(result.belowThresholdExactReadCount).toBe(2);
    expect(result.totalExactBytes).toBe(25480);
  });
  it("excludes context reads and ranks ordinary successful read-equivalent files largest first", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "md", name: "read", input: { path: "/ws/task/plan.md" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "md",
        toolName: "read",
        filePath: "/ws/task/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 2, chars: 20, bytes: 6144, label: "2 lines · 20 chars · 6 KB" },
        ts: 2,
      },
      {
        type: "tool-use",
        id: "pivan-plan",
        name: "read",
        input: { path: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md" },
        ts: 2.5,
      },
      {
        type: "tool-result",
        toolUseId: "pivan-plan",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0744-context/plan.md",
        content: "",
        isError: false,
        readSize: { lines: 3, chars: 30, bytes: 8192, label: "3 lines · 30 chars · 8 KB" },
        ts: 2.75,
      },
      { type: "tool-use", id: "ts", name: "read", input: { path: "/ws/src/App.tsx" }, ts: 3 },
      {
        type: "tool-result",
        toolUseId: "ts",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 8192, label: "1 line · 10 chars · 8 KB" },
        ts: 4,
      },
      {
        type: "tool-use",
        id: "skill",
        name: "read",
        input: { path: "/ws/.agents/skills/rh-task/SKILL.md" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "skill",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/SKILL.md",
        content: "retained tool output",
        exactResultBytes: 3000,
        isError: false,
        ts: 6,
      },
      {
        type: "tool-use",
        id: "command",
        name: "read",
        input: { file_path: "/ws/.agents/commands/rh-hygiene.md" },
        ts: 7,
      },
      {
        type: "tool-result",
        toolUseId: "command",
        toolName: "read",
        filePath: "/ws/.agents/commands/rh-hygiene.md",
        content: "retained command output",
        exactResultBytes: 3000,
        isError: false,
        ts: 8,
      },
      {
        type: "tool-use",
        id: "agents",
        name: "read",
        input: { path: "/ws/AGENTS.md" },
        ts: 9,
      },
      {
        type: "tool-result",
        toolUseId: "agents",
        toolName: "read",
        filePath: "/ws/AGENTS.md",
        content: "retained agents output",
        exactResultBytes: 6000,
        isError: false,
        ts: 10,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(2);
    expect(result.exactReadCount).toBe(2);
    expect(result.belowThresholdExactReadCount).toBe(0);
    expect(result.unavailableReadCount).toBe(0);
    expect(result.totalExactBytes).toBe(14336);
    expect(result.totalExactSizeLabel).toBe("14 KB");
    expect(result.rows.map((row) => row.filePath)).toEqual(["/ws/src/App.tsx", "/ws/task/plan.md"]);
    expect(result.rows.map((row) => row.readCount)).toEqual([1, 1]);
  });

  it("excludes skill helper docs and root task kanban context reads from largest files", () => {
    const base = MIN_LARGEST_FILE_READ_BYTES;
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "task-state",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/task-state.md",
        content: "",
        isError: false,
        readSize: { lines: 10, chars: 100, bytes: 10_000, label: "10 lines" },
        ts: 1,
      },
      {
        type: "compact",
        id: "task-lifecycle-compact",
        title: "Result: read",
        originalType: "tool-result",
        toolUseId: "task-lifecycle",
        toolName: "read",
        filePath: "/ws/.agents/skills/rh-task/task-lifecycle.md",
        isError: false,
        readSize: { lines: 10, chars: 90, bytes: 9_000, label: "10 lines" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "task-kanban",
        toolName: "read",
        filePath:
          "/ws/epics/E0013-ai-garmin-connect-trainer/T0090-document-developer-process-guardrails/kanban.json",
        content: "",
        isError: false,
        readSize: { lines: 10, chars: 80, bytes: 8_000, label: "10 lines" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "content-kanban",
        toolName: "read",
        filePath: "/ws/epics/E0007-repohub-gui/T0771-context/content/kanban.json",
        content: "",
        isError: false,
        readSize: { lines: 10, chars: 70, bytes: base + 2000, label: "10 lines" },
        ts: 4,
      },
      {
        type: "tool-result",
        toolUseId: "generic-helper",
        toolName: "read",
        filePath: "/ws/src/skills/example/task-state.md",
        content: "",
        isError: false,
        readSize: { lines: 10, chars: 60, bytes: base + 1000, label: "10 lines" },
        ts: 5,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(2);
    expect(result.exactReadCount).toBe(2);
    expect(result.totalExactBytes).toBe(base * 2 + 3000);
    expect(result.rows.map((row) => row.filePath)).toEqual([
      "/ws/epics/E0007-repohub-gui/T0771-context/content/kanban.json",
      "/ws/src/skills/example/task-state.md",
    ]);
  });

  it("aggregates repeated file reads by returned exact bytes and ranks by consumed total", () => {
    const first = MIN_LARGEST_FILE_READ_BYTES;
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "app-first",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 20, chars: 3000, bytes: first, label: "20 lines · 3000 chars" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "other",
        toolName: "read",
        filePath: "/ws/src/Other.tsx",
        content: "",
        isError: false,
        readSize: { lines: 5, chars: 1200, bytes: 1200, label: "5 lines · 1200 chars" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "app-partial",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 3, chars: 2000, bytes: 2000, label: "3 lines · 2000 chars" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "app-read",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "retained exact payload",
        exactResultBytes: 300,
        isError: false,
        ts: 4,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(4);
    expect(result.exactReadCount).toBe(2);
    expect(result.belowThresholdExactReadCount).toBe(1);
    expect(result.totalExactBytes).toBe(first + 3500);
    expect(result.totalExactSizeLabel).toBe(expectedSizeLabel(first + 3500));
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({ filePath: "/ws/src/App.tsx", bytes: first + 2300, readCount: 3 }),
    );
    expect(result.rows[0].sizeLabel).toBe(expectedSizeLabel(first + 2300));
  });

  it("returns complete qualifying rows on request while preserving default and explicit bounds", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath: `/ws/file-${index}.txt`,
      content: "",
      isError: false,
      readSize: {
        lines: 1,
        chars: MIN_LARGEST_FILE_READ_BYTES + index,
        bytes: MIN_LARGEST_FILE_READ_BYTES + index,
        label: "1 line",
      },
      ts: index,
    }));

    const result = deriveLargestExactFileReads(log);

    expect(result.rows).toHaveLength(10);
    expect(result.exactReadCount).toBe(12);
    expect(result.belowThresholdExactReadCount).toBe(0);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({ fileName: "file-11.txt", bytes: MIN_LARGEST_FILE_READ_BYTES + 11 }),
    );
    expect(result.rows[result.rows.length - 1]).toEqual(
      expect.objectContaining({ bytes: MIN_LARGEST_FILE_READ_BYTES + 2 }),
    );

    const complete = deriveLargestExactFileReads(log, null);
    expect(complete.rows).toHaveLength(12);
    expect(complete.rows[complete.rows.length - 1]).toEqual(
      expect.objectContaining({ fileName: "file-0.txt", bytes: MIN_LARGEST_FILE_READ_BYTES }),
    );
    expect(complete.totalExactBytes).toBe(result.totalExactBytes);
    expect(deriveLargestExactFileReads(log, 5)).toEqual({
      ...complete,
      rows: complete.rows.slice(0, 5),
    });
    expect(deriveLargestExactFileReads(log, 0).rows).toEqual([]);
  });

  it("counts completed eligible reads without exact bytes as unavailable without estimating", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "known",
        toolName: "read",
        filePath: "/ws/known.txt",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 100, label: "1 line · 10 chars" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "unknown",
        toolName: "read",
        filePath: "/ws/unknown.txt",
        content: "large content should not be measured here",
        isError: false,
        resultMeta: "999 lines · 999999 chars · 2 MB",
        ts: 2,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(2);
    expect(result.exactReadCount).toBe(1);
    expect(result.belowThresholdExactReadCount).toBe(1);
    expect(result.unavailableReadCount).toBe(1);
    expect(result.totalExactBytes).toBe(100);
    expect(result.totalExactSizeLabel).toBe("100 B");
    expect(result.rows).toEqual([]);
  });

  it("excludes failed reads, in-flight reads, pathless reads, and non-read tools", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "pending", name: "read", input: { path: "/ws/pending.md" }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "failed",
        toolName: "read",
        filePath: "/ws/failed.md",
        content: "not found",
        isError: true,
        exactResultBytes: 9,
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "pathless",
        toolName: "read",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 1, bytes: 1, label: "1 line" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "bash",
        toolName: "bash",
        content: "x".repeat(500),
        isError: false,
        exactResultBytes: 500,
        ts: 4,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(0);
    expect(result.exactReadCount).toBe(0);
    expect(result.rows).toEqual([]);
  });

  it("filters aggregated file rows below 5 KiB threshold but preserves aggregate-before-filter", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "large",
        toolName: "read",
        filePath: "/ws/large.ts",
        content: "",
        isError: false,
        readSize: { lines: 5, chars: 8192, bytes: 8192, label: "5 lines" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "small-a",
        toolName: "read",
        filePath: "/ws/aggregated.ts",
        content: "",
        isError: false,
        readSize: { lines: 3, chars: 2560, bytes: 2560, label: "3 lines" },
        ts: 2,
      },
      {
        type: "tool-result",
        toolUseId: "small-b",
        toolName: "read",
        filePath: "/ws/aggregated.ts",
        content: "",
        isError: false,
        readSize: { lines: 2, chars: 2560, bytes: 2560, label: "2 lines" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "tiny",
        toolName: "read",
        filePath: "/ws/tiny.ts",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 10, label: "1 line" },
        ts: 4,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(4);
    expect(result.exactReadCount).toBe(3);
    expect(result.belowThresholdExactReadCount).toBe(1);
    expect(result.unavailableReadCount).toBe(0);
    expect(result.rows.map((row) => row.fileName)).toEqual(["large.ts", "aggregated.ts"]);
    expect(result.rows.find((r) => r.filePath === "/ws/aggregated.ts")!.bytes).toBe(5120);
    expect(result.rows.find((r) => r.filePath === "/ws/aggregated.ts")!.readCount).toBe(2);
    expect(result.rows.some((r) => r.filePath === "/ws/tiny.ts")).toBe(false);
    expect(result.totalExactBytes).toBe(13322);
    expect(result.totalExactSizeLabel).toBe("13 KB");
  });

  it("uses compacted read metadata when exact bytes survived compaction", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "compact",
        id: "read-compact",
        title: "Result: read",
        detail: "/ws/old.md",
        meta: "compacted",
        originalType: "tool-result",
        toolUseId: "old",
        toolName: "read",
        filePath: "/ws/old.md",
        isError: false,
        readSize: { lines: 10, chars: 10, bytes: 6144, label: "10 lines · 10 chars" },
        ts: 1,
      },
      {
        type: "compact",
        id: "read-compact",
        title: "Result: read",
        detail: "/ws/large.json",
        meta: "compacted",
        originalType: "tool-result",
        toolUseId: "custom-tool",
        toolName: "read",
        filePath: "/ws/large.json",
        isError: false,
        exactResultBytes: 8192,
        ts: 2,
      },
      {
        type: "compact",
        id: "unknown-compact",
        title: "Result: read",
        detail: "/ws/unknown.md",
        meta: "100 MB",
        originalType: "tool-result",
        toolUseId: "unknown",
        toolName: "read",
        filePath: "/ws/unknown.md",
        isError: false,
        ts: 3,
      },
      {
        type: "compact",
        id: "agents-compact",
        title: "Result: read",
        detail: "/ws/AGENTS.md",
        meta: "compacted",
        originalType: "tool-result",
        toolUseId: "agents",
        toolName: "read",
        filePath: "/ws/AGENTS.md",
        isError: false,
        exactResultBytes: 16384,
        ts: 4,
      },
      {
        type: "compact",
        id: "skill-compact",
        title: "Result: read",
        detail: "/ws/.pi/agent/skills/agent-skill/ast-grep/skills/ast-grep/SKILL.md",
        meta: "100 MB",
        originalType: "tool-result",
        toolUseId: "skill",
        toolName: "read",
        filePath: "/ws/.pi/agent/skills/agent-skill/ast-grep/skills/ast-grep/SKILL.md",
        isError: false,
        ts: 5,
      },
    ];

    const result = deriveLargestExactFileReads(log);

    expect(result.completedReadCount).toBe(3);
    expect(result.exactReadCount).toBe(2);
    expect(result.unavailableReadCount).toBe(1);
    expect(result.rows.map((row) => row.fileName)).toEqual(["large.json", "old.md"]);
    expect(result.rows.map((row) => row.readCount)).toEqual([1, 1]);
    expect(result.totalExactBytes).toBe(14336);
    expect(result.totalExactSizeLabel).toBe("14 KB");
  });
});

describe("inferred Bash file reads", () => {
  const src = "/ws/src/big.ts";
  const skill = "/ws/.agents/skills/demo/SKILL.md";
  const exactRead = (ts: number, bytes: number): PiRpcActivityEntry[] => [
    { type: "tool-use", id: `read-${ts}`, name: "read", input: { path: src }, ts },
    {
      type: "tool-result",
      toolUseId: `read-${ts}`,
      toolName: "read",
      filePath: src,
      content: "",
      isError: false,
      readSize: { lines: 1, chars: bytes, bytes, label: `${bytes}` },
      ts: ts + 1,
    },
  ];
  const bash = (
    id: string,
    ts: number,
    reads: Array<{ path: string; bytes: number | null }>,
    isError = false,
  ): PiRpcActivityEntry[] => [
    { type: "tool-use", id, name: "bash", input: { command: "cat ..." }, ts },
    {
      type: "tool-result",
      toolUseId: id,
      toolName: "bash",
      content: isError ? "bash: gone.txt: No such file or directory" : "x".repeat(10),
      isError,
      inferredReads: reads.map(({ path, bytes }) => ({
        path,
        command: "cat",
        startLine: null,
        endLine: null,
        bytes,
        lines: bytes === null ? null : 3,
      })),
      ts: ts + 1,
    },
  ];
  const exactBytes = MIN_LARGEST_FILE_READ_BYTES + 100;
  const log: PiRpcActivityEntry[] = [
    ...exactRead(1, exactBytes),
    ...bash("bash-1", 10, [
      { path: src, bytes: 7_000 },
      { path: "/ws/src/small.ts", bytes: 100 },
      { path: skill, bytes: 900 },
      { path: "/ws/src/unknown.ts", bytes: null },
    ]),
    ...bash("bash-2", 20, [{ path: src, bytes: 7_000 }]),
    ...bash("bash-failed", 30, [{ path: "/ws/src/failed.ts", bytes: 9_000 }], true),
  ];

  it("adds tagged inferred rows beside unchanged exact rows and totals", () => {
    const exactOnly = deriveLargestExactFileReads(exactRead(1, exactBytes), null);
    const model = deriveLargestExactFileReads(log, null);
    expect(model.rows.map((row) => [row.basis, row.filePath, row.bytes, row.readCount])).toEqual([
      ["inferred", src, 14_000, 2],
      ["exact", src, exactBytes, 1],
    ]);
    expect(model.rows[0]).toMatchObject({ sizeLabel: "≈ 14 KB", fileName: "big.ts" });
    expect(model.rows[0].contributions.map((call) => call.toolUseId)).toEqual(["bash-1", "bash-2"]);
    expect(model.rows[0].contributions[0]).toMatchObject({
      name: "bash",
      returnedBytes: null,
      exactResultBytes: null,
      inferred: { command: "cat", estimatedBytes: 7_000 },
    });
    for (const field of [
      "completedReadCount",
      "exactReadCount",
      "unavailableReadCount",
      "totalExactBytes",
      "totalExactSizeLabel",
      "belowThresholdExactReadCount",
    ] as const)
      expect(model[field], field).toEqual(exactOnly[field]);
    expect(model).toMatchObject({
      inferredReadCount: 4,
      inferredFileCount: 2,
      unavailableInferredReadCount: 1,
      totalInferredBytes: 14_100,
      totalInferredSizeLabel: "≈ 14 KB",
    });
  });

  it("counts one Bash call once across compaction and keeps exact totals", () => {
    const padding: PiRpcActivityEntry[] = Array.from({ length: 205 }, (_, i) => ({
      type: "text",
      delta: "later",
      ts: 100 + i,
    }));
    const compacted = trimAndCompactActivity([...log, ...padding]);
    expect(compacted.some((entry) => entry.type === "compact" && entry.inferredReads)).toBe(true);
    const before = deriveLargestExactFileReads(log, null);
    const after = deriveLargestExactFileReads(compacted, null);
    expect(after.totalInferredBytes).toBe(before.totalInferredBytes);
    expect(after.inferredReadCount).toBe(before.inferredReadCount);
    expect(after.totalExactBytes).toBe(before.totalExactBytes);
    expect(after.rows.map((row) => [row.basis, row.bytes])).toEqual(
      before.rows.map((row) => [row.basis, row.bytes]),
    );
  });

  it("lists inferred skill reads in context loads with a separate inferred total", () => {
    const exactOnly = deriveAiSessionContext(exactRead(1, 6_000));
    const context = deriveAiSessionContext(log);
    expect(context.contextLoads).toEqual([
      expect.objectContaining({
        basis: "inferred",
        kind: "skill",
        name: "demo",
        path: skill,
        readCount: 1,
        size: expect.objectContaining({ bytes: 900, label: "≈ 900 B" }),
      }),
    ]);
    expect(context.contextLoads[0].contributions[0]).toMatchObject({
      toolUseId: "bash-1",
      inferred: { estimatedBytes: 900 },
    });
    expect(context.contextLoadTotalSize).toEqual(exactOnly.contextLoadTotalSize);
    expect(context.contextLoadInferredTotalSize).toMatchObject({
      availableReads: 1,
      bytes: 900,
      label: "≈ 900 B",
    });
    expect(context.wastedToolCalls.map((call) => call.id)).toEqual(["bash-failed"]);
    expect(sortContextLoadsByReadSize(context.contextLoads)).toHaveLength(1);
  });

  it("keeps exact and inferred reads of one context file as two rows", () => {
    const context = deriveAiSessionContext([
      { type: "tool-use", id: "r", name: "read", input: { path: skill }, ts: 1 },
      {
        type: "tool-result",
        toolUseId: "r",
        toolName: "read",
        filePath: skill,
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 50, bytes: 50, label: "1 line" },
        ts: 2,
      },
      ...bash("b", 3, [{ path: skill, bytes: 900 }]),
    ]);
    expect(context.contextLoads.map((row) => [row.basis, row.path, row.size.bytes])).toEqual([
      ["inferred", skill, 900],
      ["exact", skill, 50],
    ]);
    expect(context.contextLoadTotalSize.bytes).toBe(50);
    expect(context.contextLoadInferredTotalSize.bytes).toBe(900);
  });

  it("adds inferred markdown reads with their own total", () => {
    const context = deriveAiSessionContext(
      bash("b", 1, [{ path: "/ws/docs/guide.md", bytes: 400 }]),
    );
    expect(context.markdownReads).toEqual([
      expect.objectContaining({ basis: "inferred", name: "guide.md", readCount: 1 }),
    ]);
    expect(context.markdownReadTotalSize.availableReads).toBe(0);
    expect(context.markdownReadInferredTotalSize).toMatchObject({ bytes: 400, label: "≈ 400 B" });
  });
});
