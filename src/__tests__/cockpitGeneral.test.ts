import { describe, expect, it } from "vitest";
import { deriveLargestExactToolResults } from "../lib/cockpitGeneral";
import { trimAndCompactActivity } from "../lib/piRpcActivityLog";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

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

  it("excludes hypa_read tool results from Largest tool results", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "hypa-read",
        name: "hypa_read",
        input: { path: "/ws/large.md" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "hypa-read",
        toolName: "hypa_read",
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

    // Only the bash result should appear; hypa_read is excluded
    expect(result.rows.map((row) => row.name)).toEqual(["bash"]);
    expect(result.completedResultCount).toBe(1);
    expect(result.exactResultCount).toBe(1);
  });

  it("still includes non-read Hypa tools in Largest tool results", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "hypa-shell",
        name: "hypa_shell",
        input: { command: "find . -name '*.ts'" },
        ts: 1,
      },
      {
        type: "tool-result",
        toolUseId: "hypa-shell",
        toolName: "hypa_shell",
        content: "x".repeat(500),
        isError: false,
        ts: 2,
      },
      {
        type: "tool-use",
        id: "hypa-grep",
        name: "hypa_grep",
        input: { pattern: "TODO" },
        ts: 3,
      },
      {
        type: "tool-result",
        toolUseId: "hypa-grep",
        toolName: "hypa_grep",
        content: "x".repeat(100),
        isError: false,
        ts: 4,
      },
      {
        type: "tool-use",
        id: "hypa-read",
        name: "hypa_read",
        input: { path: "/ws/readme.md" },
        ts: 5,
      },
      {
        type: "tool-result",
        toolUseId: "hypa-read",
        toolName: "hypa_read",
        filePath: "/ws/readme.md",
        content: "",
        isError: false,
        readSize: { lines: 5, chars: 100, bytes: 2000, label: "5 lines · 100 chars · 2 KB" },
        ts: 6,
      },
    ];

    const result = deriveLargestExactToolResults(log);

    // hypa_shell and hypa_grep should appear; hypa_read excluded
    expect(result.rows.some((row) => row.name === "hypa_shell")).toBe(true);
    expect(result.rows.some((row) => row.name === "hypa_grep")).toBe(true);
    expect(result.rows.some((row) => row.name === "hypa_read")).toBe(false);
    expect(result.completedResultCount).toBe(2);
    expect(result.exactResultCount).toBe(2);
  });
});
