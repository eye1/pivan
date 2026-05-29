import { describe, expect, it } from "vitest";
import { deriveSessionObservability } from "../lib/piRpcSessionObservability";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

const ROOT = "/workspace";

describe("deriveSessionObservability", () => {
  it("derives read files and counters from stable pi rpc activity entries", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "user-input", text: "please inspect", ts: 100 },
      { type: "thinking", delta: "Need context", ts: 110, complete: true },
      { type: "text", delta: "Reading files", ts: 120 },
      { type: "tool-use", id: "read-1", name: "read", input: { path: "src/App.tsx" }, ts: 130 },
      {
        type: "tool-result",
        toolUseId: "read-1",
        toolName: "read",
        filePath: "src/App.tsx",
        content: "line1\nline2",
        resultMeta: "2 lines · 11 chars",
        isError: false,
        ts: 140,
      },
      {
        type: "tool-use",
        id: "read-2",
        name: "read",
        input: { path: "/workspace/src/App.tsx", offset: 40, limit: 20 },
        ts: 150,
      },
      {
        type: "tool-result",
        toolUseId: "read-2",
        toolName: "read",
        filePath: "/workspace/src/App.tsx",
        content: "more",
        isError: false,
        ts: 160,
      },
      { type: "tool-use", id: "bash-1", name: "bash", input: { command: "ls" }, ts: 170 },
      {
        type: "tool-result",
        toolUseId: "bash-1",
        toolName: "bash",
        content: "ok",
        isError: false,
        ts: 180,
      },
      { type: "tool-use", id: "edit-1", name: "edit", input: { path: "src/App.tsx" }, ts: 190 },
      {
        type: "tool-result",
        toolUseId: "edit-1",
        toolName: "edit",
        filePath: "src/App.tsx",
        content: "edited",
        isError: false,
        ts: 200,
      },
      { type: "tool-use", id: "write-1", name: "write", input: { path: "tmp/new.txt" }, ts: 210 },
    ];

    const result = deriveSessionObservability(log, ROOT);

    expect(result.counters).toEqual({
      reads: 2,
      writes: 1,
      edits: 1,
      bash: 1,
      thinking: 1,
      messages: 2,
    });
    expect(result.readFiles).toHaveLength(1);
    expect(result.readFiles[0]).toMatchObject({
      path: "/workspace/src/App.tsx",
      displayPath: "src/App.tsx",
      fileName: "App.tsx",
      readCount: 2,
      latestRange: "offset 40 · limit 20",
      status: "available",
    });
  });

  it("tracks read failures without adding duplicate counts for paired tool use/result", () => {
    const log: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "read-missing", name: "read", input: { path: "missing.ts" }, ts: 10 },
      {
        type: "tool-result",
        toolUseId: "read-missing",
        toolName: "read",
        filePath: "missing.ts",
        content: "not found",
        isError: true,
        ts: 20,
      },
    ];

    const result = deriveSessionObservability(log, ROOT);

    expect(result.counters.reads).toBe(1);
    expect(result.readFiles[0]).toMatchObject({
      path: "/workspace/missing.ts",
      readCount: 1,
      errorCount: 1,
      status: "unavailable",
    });
  });

  it("uses compacted historical entries for older activity", () => {
    const log: PiRpcActivityEntry[] = [
      {
        type: "compact",
        id: "tool-use:read-old",
        title: "Tool: read",
        detail: "src/old.ts",
        originalType: "tool-use",
        toolUseId: "read-old",
        toolName: "read",
        filePath: "/workspace/src/old.ts",
        ts: 1,
      },
      {
        type: "compact",
        id: "tool-result:read-old:2",
        title: "Result: read",
        detail: "src/old.ts",
        meta: "3 lines · 30 chars",
        originalType: "tool-result",
        toolUseId: "read-old",
        toolName: "read",
        filePath: "/workspace/src/old.ts",
        isError: false,
        resultMeta: "3 lines · 30 chars",
        ts: 2,
      },
    ];

    const result = deriveSessionObservability(log, ROOT);

    expect(result.counters.reads).toBe(1);
    expect(result.readFiles[0]).toMatchObject({
      displayPath: "src/old.ts",
      latestMeta: "3 lines · 30 chars",
    });
  });
});
