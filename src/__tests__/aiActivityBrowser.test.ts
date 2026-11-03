import { describe, expect, it } from "vitest";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("deriveAiActivityBrowser", () => {
  it("counts all captured operator kinds and compact summaries without deduplicating or inventing hydration", () => {
    const text = "# 同じ prompt\n\n**again** 🧭";
    const browser = deriveAiActivityBrowser([
      { type: "initial-prompt", source: "manual", text, ts: 1 },
      { type: "initial-prompt", source: "kanban-dispatcher", text, ts: 1 },
      { type: "user-input", text, ts: 1 },
      { type: "user-input", text: "", ts: 2 },
      {
        type: "compact",
        id: "old",
        originalType: "initial-prompt",
        title: "Initial prompt",
        detail: "old summary…",
        ts: 0,
      },
      { type: "compact", id: "old-user", originalType: "user-input", title: "User", ts: -1 },
      { type: "question", id: "q", method: "input", label: "not an operator message", ts: 3 },
      { type: "status", status: "Compacting context...", ts: 4 },
      { type: "text", delta: "answer", ts: 5 },
    ]);
    expect(browser.counts).toEqual({ assistant: 1, thinking: 0, tool: 0, operator: 6 });
    const operators = browser.items.filter((item) => item.category === "operator");
    expect(operators.map((item) => item.ts)).toEqual([2, 1, 1, 1, 0, -1]);
    expect(new Set(operators.map((item) => item.id)).size).toBe(6);
    expect(operators[1]).toMatchObject({ body: text, isCompacted: false });
    expect(operators[4]).toMatchObject({ body: "old summary…", isCompacted: true });
    expect(operators[5]).toMatchObject({ body: "User", isCompacted: true });
    expect(operators.every((item) => item.kind === "message" && !item.hydrateRef)).toBe(true);
    expect(deriveAiActivityBrowser([]).counts).toEqual({
      assistant: 0,
      thinking: 0,
      tool: 0,
      operator: 0,
    });
  });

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

    expect(browser.counts).toEqual({ assistant: 2, thinking: 1, tool: 1, operator: 0 });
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

  it("shows retained Bash output before size metadata even without a durable ref", () => {
    const browser = deriveAiActivityBrowser([
      {
        type: "compact",
        id: "tool-result:bash-old:1",
        originalType: "tool-result",
        toolUseId: "bash-old",
        toolName: "bash",
        title: "Result: bash",
        ts: 1,
        detail: "test result: ok. 47 passed 🧭",
        resultMeta: "47 lines · 1989 chars",
        meta: "47 lines · 1989 chars",
      },
    ]);
    expect(browser.toolCalls[0].resultPreview).toBe("test result: ok. 47 passed 🧭");
    expect(browser.toolCalls[0].resultCompactEntry?.hydrateRef).toBeUndefined();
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

    expect(browser.counts).toEqual({ assistant: 1, thinking: 0, tool: 1, operator: 0 });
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
