import { describe, expect, it } from "vitest";
import { deriveAiSessionContext } from "../lib/aiSessionContext";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

describe("deriveAiSessionContext", () => {
  it("derives latest assistant message, thinking messages, failed tools, commands, and deduped context reads", () => {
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
        id: "read-command",
        name: "read",
        input: { path: "/ws/.claude/commands/rh-checkpoint.md" },
        ts: 1004,
      },
      {
        type: "tool-result",
        toolUseId: "read-command",
        toolName: "read",
        filePath: "/ws/.claude/commands/rh-checkpoint.md",
        content: "command",
        isError: false,
        resultMeta: "20 lines",
        ts: 1005,
      },
      {
        type: "tool-use",
        id: "bash-fail",
        name: "bash",
        input: { command: "npm test" },
        ts: 1006,
      },
      {
        type: "tool-result",
        toolUseId: "bash-fail",
        toolName: "bash",
        content: "failed with exit code 1",
        isError: true,
        ts: 1007,
      },
      { type: "text", delta: "Latest assistant reply", ts: 1008 },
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
    expect(context.contextLoads).toEqual([
      expect.objectContaining({ kind: "command", name: "rh-checkpoint", readCount: 1 }),
      expect.objectContaining({ kind: "skill", name: "rh-gh-git", readCount: 1 }),
    ]);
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

  it("falls back to the latest thinking message when no assistant message exists", () => {
    const context = deriveAiSessionContext([
      { type: "thinking", delta: "First thinking trace", complete: true, ts: 1000 },
      { type: "thinking", delta: "Latest thinking trace", complete: true, ts: 1001 },
    ]);

    expect(context.messages).toHaveLength(2);
    expect(context.latestAssistantMessage).toEqual(
      expect.objectContaining({ kind: "thinking", body: "Latest thinking trace" }),
    );
  });
});
