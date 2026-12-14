import { describe, it, expect } from "vitest";
import {
  estimateContext,
  projectContext,
  type ContextComposition,
  type ContextEstimate,
} from "../shared/contextComposition";

const text = (text: string) => ({ type: "text", text });
const sample = (
  capacity: number,
  occupied: number,
  messages: unknown[] = [],
): ContextComposition => ({
  state: "known",
  capacity,
  occupied,
  estimate: estimateContext(messages),
});
const shares = (value: ContextComposition) =>
  Object.fromEntries(projectContext(value)!.segments.map((s) => [s.id, s.percent]));

describe("current-context exclusive attribution", () => {
  it("replays append/section overwrite/removal and tool replace/removal once", () => {
    const result = estimateContext([
      {
        role: "system",
        content: "base",
        sections: { a: "old", b: "drop" },
        toolsAdded: [{ name: "read", description: "old", parameters: {} }, { name: "write" }],
      },
      {
        role: "system",
        content: "more",
        sections: { a: "12345678", b: null },
        toolsRemoved: [{ name: "write" }],
        toolsAdded: [{ name: "read", description: "new", parameters: {} }],
      },
    ]);
    expect(result.weights.instructions).toBe(4);
    expect(result.weights.tools).toBe(2.25);
    expect(result.partial).toBe(false);
  });
  it("keeps images disjoint, tool arguments generic, read results only returned text, metadata excluded", () => {
    const image = { type: "image", data: "SECRET".repeat(100000), mimeType: "image/png" };
    const r = estimateContext([
      { role: "user", content: [text("1234"), image] },
      {
        role: "assistant",
        content: [
          text("1234"),
          { type: "thinking", thinking: "1234", thinkingSignature: "opaque" },
          { type: "toolCall", name: "read", arguments: { path: "skill" } },
        ],
      },
      {
        role: "toolResult",
        toolName: "read",
        content: [text("12345678"), image],
        details: { fullBytes: 900000 },
        usage: { input: 100000 },
      },
      { role: "toolResult", toolName: "documentReaderUnknown", content: [text("1234")] },
      { role: "custom", content: [text("1234"), image], details: { secret: "not context" } },
    ]);
    expect(r.weights.conversation).toBe(3);
    expect(r.weights.readMaterial).toBe(2);
    expect(r.weights.images).toBe(3600);
    expect(r.weights.injected).toBe(1);
    expect(r.weights.toolActivity).toBeGreaterThan(1);
    expect(r.reasons).toContain("opaque-thinking");
  });
  it("does not resurrect a compacted skill read or context-edited originals from summary provenance", () => {
    const current = [
      { role: "system", content: "checkpoint", toolsAdded: [] },
      { role: "compactionSummary", summary: "read skill", details: { readFiles: ["skill.md"] } },
      { role: "branchSummary", summary: "returned branch" },
      {
        role: "toolResult",
        toolName: "read",
        content: [text("replacement")],
        details: { original: "unreturned" },
      },
    ];
    const r = estimateContext(current);
    expect(r.weights.readMaterial).toBe("replacement".length / 4);
    expect(r.weights.summaries).toBeGreaterThan(0);
    expect(r.weights.instructions).toBe("checkpoint".length / 4);
  });
  it("ignores excluded direct bash and available-but-unread resources; includes known wrappers", () => {
    const r = estimateContext([
      { role: "bashExecution", command: "secret", output: "excluded", excludeFromContext: true },
      { role: "bashExecution", command: "ls", output: "ok", exitCode: 0 },
      { type: "custom", data: { persistedState: "not context" } },
    ]);
    expect(r.weights.injected).toBe("Ran `ls`\n```\nok\n```".length / 4);
    expect(r.weights.readMaterial).toBe(0);
    expect(r.reasons).toContain("unknown-role");
  });
  it.each([true, false])(
    "discloses unsupported reset flag %s without guessing effective system",
    (replace) => {
      const r = estimateContext([
        { role: "system", content: "old", toolsAdded: [{ name: "read" }] },
        { role: "system", content: "new", replace },
      ]);
      expect(r.weights.instructions).toBe(0);
      expect(r.weights.tools).toBe(0);
      expect(r.reasons).toContain("unsupported-system-reset");
    },
  );
  it("distinguishes legacy absent system/tool declarations from observed zeros", () => {
    expect(estimateContext([]).reasons).toEqual(["missing-system", "missing-tool-declarations"]);
    expect(estimateContext([{ role: "system", content: "legacy" }]).reasons).toEqual([
      "missing-tool-declarations",
    ]);
    expect(estimateContext([{ role: "system", content: "", toolsAdded: [] }]).partial).toBe(false);
  });
  it("uses bounded traversal without tokenizing huge Unicode or nested metadata", () => {
    const r = estimateContext([{ role: "user", content: "👋你好".repeat(100000) }]);
    expect(r.weights.conversation).toBe(100000);
    const limited = estimateContext(
      Array.from({ length: 60000 }, () => ({ role: "user", content: "a" })),
    );
    expect(limited.reasons).toContain("processing-limit");
    expect(limited.weights.conversation).toBeLessThan(15000);
  });
});

describe("capacity reconciliation", () => {
  it("keeps capacity denominator, unassigned occupied space and Empty", () => {
    const value = sample(100000, 25000, [{ role: "user", content: "x".repeat(80000) }]);
    expect(shares(value)).toMatchObject({ conversation: 20, unattributed: 5, empty: 75 });
  });
  it("scales overestimates rather than stealing Empty", () => {
    const value = sample(100000, 25000, [{ role: "user", content: "x".repeat(120000) }]);
    expect(shares(value)).toMatchObject({ conversation: 25, unattributed: 0, empty: 75 });
    expect(projectContext(value)?.scaled).toBe(true);
  });
  it("distinguishes confirmed zero, contradictory zero and missing/null/malformed/stale", () => {
    expect(shares(sample(100, 0)).empty).toBe(100);
    expect(projectContext(sample(100, 0, [{ role: "user", content: "x" }]))).toBeNull();
    for (const value of [null, undefined, NaN, -1, Infinity]) {
      expect(projectContext({ ...sample(100, 0), occupied: value as number })).toBeNull();
      expect(projectContext({ ...sample(100, 0), capacity: value as number })).toBeNull();
    }
    for (const state of ["stale", "updating", "unavailable"] as const) {
      expect(projectContext({ ...sample(100, 1), state })).toEqual(projectContext(sample(100, 1)));
      expect(projectContext({ state })).toBeNull();
    }
  });
  it("exposes overflow while clamping only the chart", () => {
    const value = projectContext(sample(100, 150))!;
    expect(value.usedPercent).toBe(150);
    expect(value.overflow).toBe(true);
    expect(value.segments.find((s) => s.id === "empty")?.percent).toBe(0);
    expect(value.segments.reduce((sum, s) => sum + s.percent, 0)).toBe(100);
  });
  it("conserves tenths with deterministic ties and tiny categories", () => {
    const value = sample(3, 3);
    value.estimate!.weights = Object.fromEntries(
      Object.keys(value.estimate!.weights).map((id, i) => [id, i < 3 ? 1 : 0]),
    ) as ContextEstimate["weights"];
    expect(
      projectContext(value)
        ?.segments.slice(0, 3)
        .map((s) => s.percent),
    ).toEqual([33.4, 33.3, 33.3]);
    for (let used = 1; used < 100; used++) {
      const p = projectContext(sample(100, used, [{ role: "user", content: "x" }]))!;
      expect(Math.round(p.segments.reduce((sum, s) => sum + s.percent, 0) * 10)).toBe(1000);
    }
  });
});
