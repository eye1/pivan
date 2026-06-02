import { describe, expect, it } from "vitest";
import { deriveAiSessionContext } from "../lib/aiSessionContext";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

describe("deriveAiSessionContext", () => {
  it("derives latest assistant message, thinking messages, failed tools, and skills", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "text", delta: "First assistant reply", ts: 1000 },
      { type: "thinking", delta: "Reasoning trace", ts: 1001, complete: true },
      {
        type: "tool-use",
        id: "read-skill",
        name: "read",
        input: { path: "/ws/.claude/skills/rh-gh-git/SKILL.md" },
        ts: 1002,
      },
      {
        type: "tool-result",
        toolUseId: "read-skill",
        toolName: "read",
        filePath: "/ws/.claude/skills/rh-gh-git/SKILL.md",
        content: "skill",
        isError: false,
        resultMeta: "10 lines",
        ts: 1003,
      },
      {
        type: "tool-use",
        id: "bash-fail",
        name: "bash",
        input: { command: "npm test" },
        ts: 1004,
      },
      {
        type: "tool-result",
        toolUseId: "bash-fail",
        toolName: "bash",
        content: "failed with exit code 1",
        isError: true,
        ts: 1005,
      },
      { type: "text", delta: "Latest assistant reply", ts: 1006 },
    ];

    const context = deriveAiSessionContext(log);

    expect(context.latestAssistantMessage?.body).toBe("Latest assistant reply");
    expect(context.messages.map((message) => message.kind)).toEqual([
      "assistant",
      "thinking",
      "assistant",
    ]);
    expect(context.failedToolCalls).toEqual([
      expect.objectContaining({ name: "bash", summary: "npm test" }),
    ]);
    expect(context.skills).toEqual([expect.objectContaining({ name: "rh-gh-git", readCount: 2 })]);
  });

  it("retains compacted historical message summaries", () => {
    const context = deriveAiSessionContext([
      {
        type: "compact",
        id: "text:1",
        title: "Assistant",
        detail: "Compacted assistant summary",
        originalType: "text",
        meta: "1 line",
        ts: 1,
      },
    ]);

    expect(context.latestAssistantMessage).toEqual(
      expect.objectContaining({ body: "Compacted assistant summary", isCompacted: true }),
    );
  });
});
