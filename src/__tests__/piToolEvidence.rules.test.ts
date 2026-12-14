import { describe, expect, it } from "vitest";
import {
  recordedReadArguments,
  readContribution,
  toolCallEvidence,
} from "../shared/piToolEvidence";
import type { PiRpcActivityEntry } from "../shared/piActivity";

describe("lightweight raw call evidence", () => {
  it("keeps input/result refs distinct, retaining conflicting identities without rebasing", () => {
    const input = {
      id: "call",
      name: "read",
      input: { path: "/a", offset: 0, limit: null },
      hydrateRef: { sessionPath: "/input.jsonl", lineNumber: 8, messageId: "in", blockIndex: 1 },
    };
    const result: PiRpcActivityEntry = {
      type: "tool-result",
      toolUseId: "call",
      content: "",
      isError: false,
      ts: 10,
      durationMs: 6000,
      durationBasis: "native-execution",
      exactResultBytes: 8000,
      hydrateRef: { sessionPath: "/other.jsonl", lineNumber: 12, toolUseId: "conflict" },
    };
    const call = readContribution(result, input, "/a", 8000);
    expect(call).toMatchObject({
      toolUseId: "call",
      name: "read",
      inputRef: input.hydrateRef,
      resultRef: result.hydrateRef,
      offset: 0,
      limit: null,
      durationMs: 6000,
      durationBasis: "native-execution",
    });
  });
  it("does not attach a conflicting hydrated call's line to the retained raw ID", () => {
    const result = toolCallEvidence({
      type: "compact",
      id: "ui",
      title: "result",
      originalType: "tool-result",
      toolUseId: "retained",
      ts: 1,
      hydratedEntry: {
        type: "tool-result",
        toolUseId: "foreign",
        content: "",
        isError: false,
        ts: 1,
        hydrateRef: { sessionPath: "/foreign.jsonl", lineNumber: 8 },
      },
    });
    expect(result.toolUseId).toBe("retained");
    expect(result.resultRef).toBeNull();
    expect(result.conflictingHydration).toEqual({
      toolUseId: "foreign",
      reference: { sessionPath: "/foreign.jsonl", lineNumber: 8 },
    });
  });
  it("rejects invalid numeric metadata rather than inventing zero or lines", () => {
    expect(recordedReadArguments({ path: "/a", offset: -1, limit: Infinity })).toEqual({
      path: "/a",
    });
    const entry: PiRpcActivityEntry = {
      type: "tool-result",
      toolUseId: "call",
      content: "",
      isError: true,
      ts: 10,
      exactResultBytes: NaN,
      durationMs: -1,
    };
    expect(toolCallEvidence(entry)).toMatchObject({
      exactResultBytes: null,
      durationMs: null,
      durationBasis: null,
      inputRef: null,
      resultRef: null,
    });
    expect(readContribution(entry, null, null, NaN)).toMatchObject({
      status: "error",
      returnedBytes: null,
      offset: "unavailable",
      limit: "unavailable",
    });
  });
  it("uses only matching hydrated kind, never a compact UI key as raw identity", () => {
    const entry: PiRpcActivityEntry = {
      type: "compact",
      id: "tool-result:ui-only",
      title: "result",
      originalType: "tool-result",
      ts: 1,
      hydratedEntry: {
        type: "tool-use",
        id: "wrong-kind",
        name: "read",
        input: {},
        ts: 2,
        hydrateRef: { sessionPath: "/wrong.jsonl", lineNumber: 9 },
      },
    };
    expect(toolCallEvidence(entry)).toMatchObject({
      toolUseId: null,
      inputRef: null,
      resultRef: null,
    });
    expect(
      toolCallEvidence({
        ...entry,
        hydratedEntry: {
          type: "tool-result",
          toolUseId: "real",
          content: "",
          isError: false,
          ts: 1,
          hydrateRef: { sessionPath: "/saved.jsonl", lineNumber: 9 },
        },
      }),
    ).toMatchObject({ toolUseId: "real", resultRef: { lineNumber: 9 } });
  });
});
