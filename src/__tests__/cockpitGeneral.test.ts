import { describe, expect, it } from "vitest";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
} from "../lib/cockpitGeneral";
import { trimAndCompactActivity } from "../lib/piRpcActivityLog";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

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
        ts: 2_500,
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
        ts: 5_200,
      },
      {
        type: "tool-result",
        toolUseId: "retained-fast",
        toolName: "write",
        content: "ok",
        isError: false,
        durationMs: 250,
        ts: 7_000,
      },
    ];

    const result = deriveLongestLastingToolCalls(log);

    expect(result.eligibleDurationCount).toBe(3);
    expect(result.rows.map((row) => [row.name, row.durationMs, row.status])).toEqual([
      ["read", 2_000, "done"],
      ["bash", 1_200, "error"],
      ["write", 250, "done"],
    ]);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        filePath: "/ws/src/App.tsx",
        durationLabel: "2.0 s",
      }),
    );
  });

  it("excludes missing and invalid durations silently and caps displayed rows at ten", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `tool-${index}`,
      toolName: "bash",
      content: "ok",
      isError: false,
      durationMs: index + 1,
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

    const result = deriveLongestLastingToolCalls(log);

    expect(result.eligibleDurationCount).toBe(12);
    expect(result.rows).toHaveLength(10);
    expect(result.rows[0]).toEqual(expect.objectContaining({ durationMs: 12 }));
    expect(result.rows.some((row) => row.id.includes("missing"))).toBe(false);
    expect(result.rows.some((row) => row.id.includes("negative"))).toBe(false);
  });

  it("keeps compacted tool-result duration metadata available for duration ranking", () => {
    const olderLongest = {
      type: "tool-result" as const,
      toolUseId: "old-slow",
      toolName: "bash",
      content: "slow output",
      isError: false,
      durationMs: 12_345,
      ts: 1,
    };
    const filler: PiRpcActivityEntry[] = Array.from({ length: 220 }, (_, index) => ({
      type: "text" as const,
      delta: `message ${index}`,
      ts: 2 + index,
    }));
    const compacted = trimAndCompactActivity([olderLongest, ...filler]);

    expect(compacted[0]).toMatchObject({ type: "compact", durationMs: 12_345 });
    const result = deriveLongestLastingToolCalls(compacted);

    expect(result.rows).toEqual([
      expect.objectContaining({ name: "bash", durationMs: 12_345, durationLabel: "12 s" }),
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
    expect(result.unavailableResultCount).toBe(0);
    expect(result.totalExactBytes).toBe(2);
    expect(result.totalExactSizeLabel).toBe("2 B");
    expect(result.rows.map((row) => row.name)).toEqual(["bash"]);
    expect(result.rows[0]).toEqual(expect.objectContaining({ bytes: 2, sizeLabel: "2 B" }));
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

    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({
        name: "bash",
        input: { command },
        inputSummary: command,
        inputDetail: command,
        detail: `Result preview:\n${boundaryError}`,
      }),
    );
  });

  it("limits to the top ten and includes compacted non-read results only when exact bytes remain", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `tool-${index}`,
      toolName: "bash",
      content: "x".repeat(index + 1),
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
      readSize: { lines: 1, chars: 4096, bytes: 4096, label: "1 line · 4096 chars · 4 KB" },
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
      exactResultBytes: 20,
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

    expect(result.rows).toHaveLength(10);
    expect(result.exactResultCount).toBe(13);
    expect(result.totalExactBytes).toBe(98);
    expect(result.totalExactSizeLabel).toBe("98 B");
    expect(result.rows[0]).toEqual(expect.objectContaining({ bytes: 20 }));
    expect(result.rows.some((row) => row.id.includes("compact-sized"))).toBe(false);
    expect(result.rows.some((row) => row.id.includes("compact-exact"))).toBe(true);
    expect(result.rows.some((row) => row.id.includes("compact-unsized"))).toBe(false);
    expect(result.unavailableResultCount).toBe(1);
  });

  it("keeps session-wide top results after older non-read activity compacts", () => {
    const olderLargest = {
      type: "tool-result" as const,
      toolUseId: "old-largest",
      toolName: "bash",
      content: "x".repeat(5000),
      isError: false,
      ts: 1,
    };
    const recentResults: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `recent-${index}`,
      toolName: "bash",
      content: "x".repeat(index + 1),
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

    expect(compacted[0]).toMatchObject({ type: "compact", exactResultBytes: 5000 });
    expect(result.rows[0]).toEqual(
      expect.objectContaining({ name: "bash", bytes: 5000, preview: expect.any(String) }),
    );
    expect(result.rows).toHaveLength(10);
    expect(result.exactResultCount).toBe(13);
    expect(result.totalExactBytes).toBe(5078);
    expect(result.totalExactSizeLabel).toBe("5.0 KB");
    expect(result.unavailableResultCount).toBe(0);
  });

  it("keeps General largest result details bounded instead of duplicating full bodies", () => {
    const largeBody = `${"x".repeat(4_000)}UNRETAINED_TAIL`;
    const largeInput = { payload: "y".repeat(4_000) };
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
        content: "hello",
        isError: false,
        ts: 4,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    // Only the bash result should appear; read is excluded
    expect(result.rows.map((row) => row.name)).toEqual(["bash"]);
    expect(result.completedResultCount).toBe(1);
    expect(result.exactResultCount).toBe(1);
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
        content: "x".repeat(500),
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
        content: "x".repeat(100),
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

    // custom_shell and custom_grep should appear; read excluded
    expect(result.rows.some((row) => row.name === "custom_shell")).toBe(true);
    expect(result.rows.some((row) => row.name === "custom_grep")).toBe(true);
    expect(result.rows.some((row) => row.name === "read")).toBe(false);
    expect(result.completedResultCount).toBe(2);
    expect(result.exactResultCount).toBe(2);
  });
});

describe("deriveLargestExactFileReads", () => {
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
        readSize: { lines: 2, chars: 20, bytes: 2000, label: "2 lines · 20 chars · 2 KB" },
        ts: 2,
      },
      { type: "tool-use", id: "ts", name: "read", input: { path: "/ws/src/App.tsx" }, ts: 3 },
      {
        type: "tool-result",
        toolUseId: "ts",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 1, chars: 10, bytes: 5000, label: "1 line · 10 chars · 5 KB" },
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
    expect(result.unavailableReadCount).toBe(0);
    expect(result.totalExactBytes).toBe(7000);
    expect(result.totalExactSizeLabel).toBe("6.8 KB");
    expect(result.rows.map((row) => row.filePath)).toEqual(["/ws/src/App.tsx", "/ws/task/plan.md"]);
    expect(result.rows.map((row) => row.readCount)).toEqual([1, 1]);
  });

  it("aggregates repeated file reads by returned exact bytes and ranks by consumed total", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "app-first",
        toolName: "read",
        filePath: "/ws/src/App.tsx",
        content: "",
        isError: false,
        readSize: { lines: 20, chars: 1000, bytes: 1000, label: "20 lines · 1000 chars" },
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
        readSize: { lines: 3, chars: 900, bytes: 900, label: "3 lines · 900 chars" },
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
    expect(result.totalExactBytes).toBe(3400);
    expect(result.rows.map((row) => [row.filePath, row.bytes, row.readCount])).toEqual([
      ["/ws/src/App.tsx", 2200, 3],
      ["/ws/src/Other.tsx", 1200, 1],
    ]);
    expect(result.rows[0].sizeLabel).toBe("2.1 KB");
  });

  it("caps displayed exact aggregate file rows at ten while totals include every exact read", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 12 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `read-${index}`,
      toolName: "read",
      filePath: `/ws/file-${index}.txt`,
      content: "",
      isError: false,
      readSize: { lines: 1, chars: index + 1, bytes: index + 1, label: "1 line" },
      ts: index,
    }));

    const result = deriveLargestExactFileReads(log);

    expect(result.rows).toHaveLength(10);
    expect(result.exactReadCount).toBe(12);
    expect(result.totalExactBytes).toBe(78);
    expect(result.rows[0]).toEqual(expect.objectContaining({ fileName: "file-11.txt", bytes: 12 }));
    expect(result.rows[result.rows.length - 1]).toEqual(expect.objectContaining({ bytes: 3 }));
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
    expect(result.unavailableReadCount).toBe(1);
    expect(result.totalExactBytes).toBe(100);
    expect(result.rows).toEqual([expect.objectContaining({ filePath: "/ws/known.txt" })]);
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
        readSize: { lines: 10, chars: 10, bytes: 4096, label: "10 lines · 10 chars" },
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
    expect(result.totalExactBytes).toBe(12288);
    expect(result.totalExactSizeLabel).toBe("12 KB");
  });
});
