import { describe, expect, it } from "vitest";
import { deriveNohupCalls } from "../features/cockpit/domain/nohupCalls";
import type { PiRpcActivityEntry } from "../shared/piActivity";
import { trimAndCompactActivity } from "../shared/piRpcActivityLog";

const call = (id: string, command: unknown, ts = 1): PiRpcActivityEntry => ({
  type: "tool-use",
  id,
  name: "Bash",
  input: { command },
  ts,
});
const stream = (partialArgs: string): PiRpcActivityEntry => ({
  type: "tool-call-streaming",
  id: "a",
  name: "bash",
  partialArgs,
  ts: 2,
});
const compact = (
  extra: Partial<Extract<PiRpcActivityEntry, { type: "compact" }>> = {},
): Extract<PiRpcActivityEntry, { type: "compact" }> => ({
  type: "compact",
  id: "tool-use:a",
  toolUseId: "a",
  toolName: "bash",
  title: "Tool: bash",
  originalType: "tool-use",
  detail: "nohup job",
  ts: 1,
  ...extra,
});

describe("recorded nohup command projection", () => {
  it.each([
    ["nohup job", 1],
    ["/usr/bin/nohup job", 1],
    ["(nohup job)&", 1],
    ["echo 'nohup'", 1],
    ["nohup a; nohup b", 1],
    ["my_nohup", 0],
    ["nohup-helper", 0],
    ["nohup.log", 0],
    ["NOHUP job", 0],
    ["", 0],
  ])("matches the bounded case-sensitive marker in %s", (command, count) => {
    expect(deriveNohupCalls([call("a", command)]).count).toBe(count);
  });

  it("counts logical IDs, not occurrences, timestamps, completions or result prose", () => {
    const result: PiRpcActivityEntry = {
      type: "tool-result",
      toolUseId: "a",
      toolName: "bash",
      content: "nohup".repeat(500),
      isError: true,
      ts: 10,
    };
    expect(
      deriveNohupCalls([
        call("a", "nohup job", 1),
        result,
        call("b", "nohup job", 2),
        call("a", "nohup job", 1),
        {
          ...(call("read", "nohup") as Extract<PiRpcActivityEntry, { type: "tool-use" }>),
          name: "read",
        },
      ]),
    ).toEqual({
      count: 2,
      matchingIds: ["b", "a"],
      mostRecentId: "b",
      unavailableInputs: 0,
      fullHistoryCoverage: "unknown",
    });
    expect(deriveNohupCalls([result, { ...result, toolUseId: "b" }])).toMatchObject({
      count: 0,
      unavailableInputs: 2,
    });
    expect(deriveNohupCalls([])).toMatchObject({
      count: 0,
      mostRecentId: null,
      fullHistoryCoverage: "unknown",
    });
  });

  it.each([undefined, null, 1, {}, ["nohup"]])("does not guess malformed command %j", (command) => {
    expect(deriveNohupCalls([call("a", command)])).toMatchObject({
      count: 0,
      unavailableInputs: 1,
    });
  });

  it("never uses input summaries, JSON envelope keys, output, or unknown identities", () => {
    const entries: PiRpcActivityEntry[] = [
      { type: "tool-use", id: "summary", name: "bash", input: { summary: "nohup" }, ts: 1 },
      stream('{"nohup":"job"}'),
      compact(),
      compact({ id: "legacy", toolUseId: undefined }),
      { ...(call(" ", "nohup") as Extract<PiRpcActivityEntry, { type: "tool-use" }>) },
      {
        type: "tool-output-streaming",
        toolUseId: "out",
        toolName: "bash",
        content: "nohup",
        ts: 2,
      },
    ];
    expect(deriveNohupCalls(entries)).toMatchObject({ count: 0, unavailableInputs: 5 });
  });

  it("requires decoded command input and gives final input precedence in either order", () => {
    expect(deriveNohupCalls([stream('{"command":"nohup job"}')]).count).toBe(1);
    for (const partial of [
      '{"command":"nohu',
      '{"command":"nohup ',
      '{"other":"nohup"}',
      "nohup",
    ]) {
      expect(deriveNohupCalls([stream(partial)])).toMatchObject({ count: 0, unavailableInputs: 1 });
    }
    for (const entries of [
      [stream('{"command":"nohup job"}'), call("a", "echo safe")],
      [call("a", "echo safe"), stream('{"command":"nohup job"}')],
    ])
      expect(deriveNohupCalls(entries)).toMatchObject({ count: 0, unavailableInputs: 0 });
    expect(deriveNohupCalls([call("a", "nohup job"), stream('{"command":"nohu')]).count).toBe(1);
  });

  it("keeps proven command detail through actual compaction, hydration and disclosure release", () => {
    const raw = call("a", "nohup job");
    const retained = trimAndCompactActivity([
      raw,
      ...Array.from({ length: 205 }, (_, ts): PiRpcActivityEntry => ({
        type: "status",
        status: "idle",
        ts: ts + 2,
      })),
    ]);
    const first = retained[0];
    expect(first).toMatchObject({
      type: "compact",
      toolInputDetailSource: "command",
      detail: "nohup job",
    });
    expect(deriveNohupCalls(retained).count).toBe(1);
    if (first.type !== "compact" || raw.type !== "tool-use")
      throw new Error("fixture compaction failed");
    const hydrated = { ...first, hydratedEntry: { ...raw, id: "mismatched-optional-id" } };
    expect(deriveNohupCalls([first, hydrated, raw])).toMatchObject({
      count: 1,
      matchingIds: ["a"],
    });
    expect(deriveNohupCalls([{ ...hydrated, hydratedEntry: undefined }]).count).toBe(1);
    // Legacy details have no proven command provenance; explicit hydration can resolve them.
    expect(deriveNohupCalls([compact({ hydratedEntry: raw })]).count).toBe(1);
    expect(deriveNohupCalls([compact()])).toMatchObject({ count: 0, unavailableInputs: 1 });
  });

  it("tags only command-derived detail and resets with replacement/clear instead of accumulating", () => {
    const raws: PiRpcActivityEntry[] = [
      {
        type: "tool-use",
        id: "path",
        name: "bash",
        input: { path: "nohup", command: "echo safe" },
        ts: 1,
      },
      { type: "tool-use", id: "summary", name: "bash", input: { summary: "nohup" }, ts: 2 },
      { type: "tool-use", id: "string", name: "bash", input: "nohup", ts: 3 },
      {
        type: "tool-use",
        id: "empty",
        name: "bash",
        input: { command: "", summary: "nohup" },
        ts: 4,
      },
    ];
    const compacted = trimAndCompactActivity([
      ...raws,
      ...Array.from({ length: 205 }, (_, ts): PiRpcActivityEntry => ({
        type: "status",
        status: "idle",
        ts: ts + 4,
      })),
    ]);
    expect(
      compacted.slice(0, 4).every((e) => e.type === "compact" && !e.toolInputDetailSource),
    ).toBe(true);
    expect(deriveNohupCalls(compacted)).toMatchObject({ count: 0, unavailableInputs: 4 });
    expect(deriveNohupCalls([call("a", "nohup")]).count).toBe(1);
    expect(deriveNohupCalls([call("replacement", "echo safe")]).count).toBe(0);
    expect(deriveNohupCalls([]).count).toBe(0);
  });
});
