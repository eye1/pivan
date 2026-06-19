import { describe, expect, it } from "vitest";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import {
  compactionStatusLabel,
  measureReadResultSize,
  trimAndCompactActivity,
} from "../lib/piRpcActivityLog";

describe("piRpcActivityLog helpers", () => {
  it("measures read result labels without changing slice state shape", () => {
    expect(measureReadResultSize("one\ntwo")).toMatchObject({
      lines: 2,
      chars: 7,
      label: "2 lines · 7 chars",
    });
  });

  it("preserves recent activity and compacts older entries", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 102 }, (_, index) => ({
      type: "text",
      delta: `message ${index}`,
      ts: index,
    }));

    const compacted = trimAndCompactActivity(log);

    expect(compacted[0]).toMatchObject({ type: "compact", title: "Assistant" });
    expect(compacted[1]).toMatchObject({ type: "compact", title: "Assistant" });
    expect(compacted[2]).toEqual(log[2]);
  });

  it("retains compact metadata for older tool results", () => {
    const log: PiRpcActivityEntry[] = Array.from({ length: 101 }, (_, index) =>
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
  });

  it("keeps compaction status labels stable", () => {
    expect(compactionStatusLabel("manual")).toBe("Compacting context...");
    expect(compactionStatusLabel("overflow")).toBe("Context overflow detected, Auto-compacting...");
    expect(compactionStatusLabel("auto")).toBe("Auto-compacting...");
  });
});
