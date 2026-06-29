import { describe, expect, it } from "vitest";
import { deriveLargestExactToolResults } from "../lib/cockpitGeneral";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

describe("deriveLargestExactToolResults", () => {
  it("ranks completed tool results by exact retained bytes and read metadata only", () => {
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

    expect(result.completedResultCount).toBe(3);
    expect(result.unavailableResultCount).toBe(1);
    expect(result.rows.map((row) => row.name)).toEqual(["read", "bash"]);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({ filePath: "/ws/large.md", bytes: 1536, sizeLabel: "1.5 KB" }),
    );
    expect(result.rows[1]).toEqual(expect.objectContaining({ bytes: 2, sizeLabel: "2 B" }));
  });

  it("limits to the top ten and includes compacted results only when exact bytes remain", () => {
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
      id: "compact-unsized",
      title: "Result: bash",
      detail: "history only",
      meta: "999 KB",
      originalType: "tool-result",
      ts: 21,
      toolUseId: "compact-unsized",
      toolName: "bash",
      isError: false,
    });

    const result = deriveLargestExactToolResults(log);

    expect(result.rows).toHaveLength(10);
    expect(result.rows[0]).toEqual(
      expect.objectContaining({ id: expect.stringContaining("compact-sized"), bytes: 4096 }),
    );
    expect(result.rows.some((row) => row.id.includes("compact-unsized"))).toBe(false);
    expect(result.unavailableResultCount).toBe(1);
  });
});
