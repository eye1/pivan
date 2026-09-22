import { describe, expect, it } from "vitest";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("deriveAiActivityBrowser", () => {
  it("derives a newest-first mixed assistant, thinking, and tool-call stream", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "text", delta: "Assistant one", ts: 1000 },
      { type: "thinking", delta: "Thinking one", complete: true, ts: 1001 },
      {
        type: "tool-use",
        id: "read-1",
        name: "read",
        input: { file_path: "/ws/README.md" },
        ts: 1002,
      },
      {
        type: "tool-result",
        toolUseId: "read-1",
        toolName: "read",
        filePath: "/ws/README.md",
        content: "",
        isError: false,
        resultMeta: "12 lines · 80 chars",
        ts: 1003,
      },
      { type: "text", delta: "Assistant two", ts: 1004 },
    ];

    const browser = deriveAiActivityBrowser(log);

    expect(browser.counts).toEqual({ assistant: 2, thinking: 1, tool: 1 });
    expect(browser.items.map((item) => item.category)).toEqual([
      "assistant",
      "tool",
      "thinking",
      "assistant",
    ]);
    expect(browser.toolCalls[0]).toEqual(
      expect.objectContaining({
        id: "tool:read-1",
        name: "read",
        status: "done",
        filePath: "/ws/README.md",
        resultPreview: "12 lines · 80 chars",
      }),
    );
  });

  it("keeps compacted historical summaries hydratable without requiring full bodies", () => {
    const browser = deriveAiActivityBrowser([
      {
        type: "compact",
        id: "text:old",
        title: "Assistant",
        detail: "Old compact assistant summary",
        originalType: "text",
        ts: 1,
        hydrateRef: { sessionPath: "/sessions/a.jsonl", lineNumber: 10 },
      },
      {
        type: "compact",
        id: "tool-result:read-old:2",
        title: "Result: read",
        detail: "/ws/old.md",
        meta: "30 lines · 200 chars",
        originalType: "tool-result",
        toolUseId: "read-old",
        toolName: "read",
        filePath: "/ws/old.md",
        ts: 2,
        hydrateRef: { sessionPath: "/sessions/a.jsonl", lineNumber: 11, toolUseId: "read-old" },
      },
    ]);

    expect(browser.counts).toEqual({ assistant: 1, thinking: 0, tool: 1 });
    expect(browser.items[1]).toEqual(
      expect.objectContaining({
        kind: "message",
        category: "assistant",
        body: "Old compact assistant summary",
        compactId: "text:old",
      }),
    );
    expect(browser.toolCalls[0]).toEqual(
      expect.objectContaining({
        id: "tool:read-old",
        status: "done",
        summary: "/ws/old.md",
        resultPreview: "30 lines · 200 chars",
      }),
    );
  });
});
