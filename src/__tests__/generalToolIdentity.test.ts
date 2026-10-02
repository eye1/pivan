import { describe, expect, it } from "vitest";
import { deriveAiActivityBrowser } from "../features/cockpit/domain/aiActivityBrowser";
import { deriveAiSessionContext } from "../shared/aiSessionContext";
import {
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
} from "../features/cockpit/domain/cockpitGeneral";
import type { PiRpcActivityEntry } from "../shared/piActivity";

const result = (id: string): Extract<PiRpcActivityEntry, { type: "tool-result" }> => ({
  type: "tool-result",
  toolUseId: id,
  toolName: "bash",
  content: "x".repeat(3000),
  durationMs: 6000,
  isError: true,
  ts: 7000,
});
const compact = (id: string, extra = {}): Extract<PiRpcActivityEntry, { type: "compact" }> => ({
  type: "compact",
  id,
  originalType: "tool-result",
  title: "Result: bash",
  toolName: "bash",
  exactResultBytes: 3000,
  durationMs: 6000,
  isError: true,
  ts: 7000,
  ...extra,
});

describe("General tool targets match AI Trace", () => {
  it.each<{ name: string; log: PiRpcActivityEntry[]; ids: string[] }>([
    {
      name: "paired duplicate names and punctuation",
      log: [
        {
          type: "tool-use",
          id: "one:call/with.punctuation",
          name: "bash",
          input: { command: "same" },
          ts: 1,
        },
        result("one:call/with.punctuation"),
        { type: "tool-use", id: "two:call", name: "bash", input: { command: "same" }, ts: 2 },
        result("two:call"),
      ],
      ids: ["one:call/with.punctuation", "two:call"],
    },
    { name: "result only", log: [result("result:only")], ids: ["result:only"] },
    {
      name: "compact explicit ID",
      log: [compact("unrelated:key", { toolUseId: "explicit:id" })],
      ids: ["explicit:id"],
    },
    {
      name: "compact normalized fallback",
      log: [compact("tool-result:fallback:colon")],
      ids: ["fallback:colon"],
    },
    { name: "compact unprefixed fallback", log: [compact("legacy:call")], ids: ["legacy:call"] },
    {
      name: "hydrated explicit identity",
      log: [
        compact("tool-result:other", {
          toolUseId: "retained:id",
          hydratedEntry: result("detail:id"),
        }),
      ],
      ids: ["retained:id"],
    },
    {
      name: "hydrated fallback identity",
      log: [compact("tool-result:retained:id", { hydratedEntry: result("detail:id") })],
      ids: ["retained:id"],
    },
  ])("$name", ({ log, ids }) => {
    const browserIds = deriveAiActivityBrowser(log)
      .toolCalls.map((row) => row.id)
      .sort();
    expect(browserIds).toEqual(ids.map((id) => `tool:${id}`).sort());
    const timing = deriveLongestLastingToolCalls(log);
    // Legacy durations remain inspectable but are never ranked or relabeled as execution.
    expect(timing.eligibleDurationCount).toBe(0);
    expect(timing.unavailableDurationCount).toBe(ids.length);
    for (const rows of [
      [...timing.rows, ...timing.unavailableRows],
      deriveLargestExactToolResults(log).rows,
      deriveAiSessionContext(log).failedToolCalls,
    ]) {
      expect(rows.map((row) => row.toolId).sort()).toEqual([...ids].sort());
      expect(rows.map((row) => `tool:${row.toolId}`).sort()).toEqual(browserIds);
    }
  });

  it("keeps failed read calls inspectable without adding them to largest tool results", () => {
    const log: PiRpcActivityEntry[] = [{ ...result("read:failure"), toolName: "read" }];
    expect(deriveAiSessionContext(log).failedToolCalls[0].toolId).toBe("read:failure");
    expect(deriveAiActivityBrowser(log).toolCalls[0].id).toBe("tool:read:failure");
    expect(deriveLargestExactToolResults(log).rows).toEqual([]);
  });
});
