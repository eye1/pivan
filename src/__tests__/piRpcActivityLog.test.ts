import { describe, expect, it } from "vitest";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import {
  compactionStatusLabel,
  measureExactResultBytes,
  measureReadResultSize,
  trimAndCompactActivity,
} from "../lib/piRpcActivityLog";

describe("piRpcActivityLog helpers", () => {
  it("measures exact UTF-8 result bytes without changing slice state shape", () => {
    expect(measureExactResultBytes("one\ntwo")).toBe(7);
    expect(measureExactResultBytes("π")).toBe(2);
    expect(measureReadResultSize("one\ntwo")).toMatchObject({
      lines: 2,
      chars: 7,
      bytes: 7,
      label: "2 lines · 7 chars",
    });
  });

  it("preserves recent activity and compacts older entries", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 202 }, (_, index) => ({
      type: "text",
      delta: `message ${index}`,
      ts: index,
    }));

    const compacted = trimAndCompactActivity(log);

    expect(compacted[0]).toMatchObject({ type: "compact", title: "Assistant" });
    expect(compacted[1]).toMatchObject({ type: "compact", title: "Assistant" });
    expect(compacted[2]).toEqual(log[2]);
  });

  it("retains compact metadata for older tool results without preserving read bodies as exact rows", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 201 }, (_, index) =>
      index === 0
        ? {
            type: "tool-result",
            toolUseId: "tool-1",
            toolName: "read",
            filePath: "README.md",
            content: "hello",
            isError: false,
            ts: 1,
            resultMeta: "1 line · 5 chars",
          }
        : { type: "text", delta: `message ${index}`, ts: index },
    );

    expect(trimAndCompactActivity(log)[0]).toMatchObject({
      type: "compact",
      title: "Result: read",
      detail: "README.md",
      resultMeta: "1 line · 5 chars",
    });
    expect(trimAndCompactActivity(log)[0]).not.toHaveProperty("exactResultBytes");
  });

  it("preserves exact non-read result bytes when older activity is compacted", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "tool-result",
        toolUseId: "tool-1",
        toolName: "bash",
        content: "π".repeat(1024),
        isError: false,
        ts: 1,
      },
      ...Array.from({ length: 200 }, (_, index) => ({
        type: "text" as const,
        delta: `message ${index}`,
        ts: index + 2,
      })),
    ];

    expect(trimAndCompactActivity(log)[0]).toMatchObject({
      type: "compact",
      title: "Result: bash",
      exactResultBytes: 2048,
    });
    expect((trimAndCompactActivity(log)[0] as { detail?: string }).detail?.length).toBeLessThan(
      250,
    );
  });

  it("compacts recent full bodies once the live body budget is exceeded", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 5 }, (_, index) => ({
      type: "tool-result" as const,
      toolUseId: `large-${index}`,
      toolName: "bash",
      content: "x".repeat(600_000),
      isError: false,
      ts: index,
    }));

    const compacted = trimAndCompactActivity(log);
    const rawResults = compacted.filter((entry) => entry.type === "tool-result");
    const compactResults = compacted.filter(
      (entry): entry is Extract<PiRpcActivityEntry, { type: "compact" }> =>
        entry.type === "compact" && entry.originalType === "tool-result",
    );

    expect(rawResults).toHaveLength(1);
    expect(rawResults[0]).toBe(log[4]);
    expect(compactResults).toHaveLength(4);
    expect(compactResults[0]).toMatchObject({
      type: "compact",
      title: "Result: bash",
      exactResultBytes: 600_000,
    });
    expect(compactResults[0].detail?.length).toBeLessThan(250);
  });

  it("keeps compaction status labels stable", () => {
    expect(compactionStatusLabel("manual")).toBe("Compacting context...");
    expect(compactionStatusLabel("overflow")).toBe("Context overflow detected, Auto-compacting...");
    expect(compactionStatusLabel("auto")).toBe("Auto-compacting...");
  });
});
