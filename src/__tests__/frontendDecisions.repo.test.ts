import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";

const { analyzeModule } = await import(
  pathToFileURL(resolve("frontend-tooling/frontend-decisions.mjs")).href
);
const { checkFrontendDecisions, frontendDecisionReport } = await import(
  pathToFileURL(resolve("scripts/check_frontend_decisions.mjs")).href
);
const ui = "src/features/sample/ui/Panel.tsx";
const hook = "src/features/sample/hooks/useWork.ts";
const rule = "function choose(ready: boolean) { return ready ? 'ready' : 'waiting'; }";
const work = "async () => { await load(); }";
const thresholds = {
  minDecisionUnitBytes: 1,
  rulesInsideBytes: rule.length,
  uiWorkflowBytes: work.length,
  hookWorkflowBytes: work.length + 1,
};

describe("frontend decision flags", () => {
  it("flags a module helper at its threshold, but not one byte below or outside UI/hooks", () => {
    expect(analyzeModule(ui, rule, thresholds)).toMatchObject({
      rulesInside: true,
      pureRuleBytes: rule.length,
      workflowInside: false,
    });
    expect(analyzeModule(ui, rule.replace(" {", "{"), thresholds).rulesInside).toBe(false);
    expect(
      analyzeModule("src/features/sample/domain/choose.ts", rule, thresholds).rulesInside,
    ).toBe(false);
    expect(
      analyzeModule(ui, rule, { ...thresholds, minDecisionUnitBytes: rule.length + 1 })
        .decisionBytes,
    ).toBe(0);
  });

  it("ignores JSX and named hook wrappers but finds their inner workflow callbacks", () => {
    const source = `function Panel() {
      if (!ready) return null;
      return <><div /></>;
    }
    function useStateful() {
      if (ready) return useEffect(${work});
      return null;
    }
    const useObject = function named() { if (ready) return {}; };`;
    expect(analyzeModule(ui, source, thresholds)).toMatchObject({
      decisionBytes: work.length,
      pureRuleBytes: 0,
      workflowBytes: work.length,
    });
  });

  it("does not count a decision nested in a counted unit twice", () => {
    const outer = `function outer(ready: boolean) { ${rule} return choose(ready); }`;
    expect(analyzeModule(ui, outer, thresholds)).toMatchObject({
      decisionBytes: outer.length,
      pureRuleBytes: outer.length,
    });
  });

  it("uses different workflow thresholds for hooks and UI", () => {
    const source = `const run = ${work};`;
    expect(analyzeModule(ui, source, thresholds).workflowInside).toBe(true);
    expect(analyzeModule(hook, source, thresholds).workflowInside).toBe(false);
    expect(
      analyzeModule(
        hook,
        `const run = ${work.replace("await load()", "await reload()")};`,
        thresholds,
      ).workflowInside,
    ).toBe(true);
  });

  it.each([
    ["await", "", "async function run() { await load(); }", true],
    ["async", "", "async function run() { load(); }", true],
    ["dispatch", "", "function run() { dispatch(start()); dispatch(finish()); }", true],
    [
      "service alias",
      "import { request as load } from '../services/work';",
      "function run() { if (ready) load(); }",
      true,
    ],
    [
      "service namespace",
      "import * as io from '../services/work';",
      "function run() { ready && io.load(); }",
      true,
    ],
    [
      "type-only import",
      "import type { load } from '../services/work';",
      "function run() { if (ready) load(); }",
      false,
    ],
    [
      "inline type-only import",
      "import { type load, save } from '../services/work';",
      "function run() { if (ready) load(); }",
      false,
    ],
    [
      "unrelated value import",
      "import { load } from '../domain/work';",
      "function run() { if (ready) load(); }",
      false,
    ],
    ["single unbranched dispatch", "", "function run() { dispatch(start()); }", false],
    ["local setter and then", "", "function run() { setBusy(true); task.then(done); }", false],
  ])("detects workflow by %s", (_name, imports, fn, expected) => {
    const result = analyzeModule(ui, `${imports}\n${fn}`, { ...thresholds, uiWorkflowBytes: 1 });
    expect(result.workflowInside).toBe(expected);
  });
});

function withFixture(run: (root: string, write: (file: string, source: string) => void) => void) {
  const root = mkdtempSync(resolve(tmpdir(), "pivan-frontend-decisions-"));
  const write = (file: string, source: string) => {
    const path = resolve(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, source);
  };
  try {
    run(root, write);
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
}

const decisionsPath = "frontend-tooling/frontend-decisions.json";
const decisionManifest = {
  schemaVersion: 1,
  thresholds,
  flagAllowlist: [],
  sizes: [],
};
const productionSizesPath = "scripts/production-file-sizes.json";
const moduleSource = `${rule}\nconst run = ${work};\nconst label = 'é';`;
const bytes = Buffer.byteLength(moduleSource);
const allowance = {
  flag: "rulesInside",
  path: ui,
  reason: "Sample panel retains selection rules",
};
const workflowAllowance = { ...allowance, flag: "workflowInside" };
const size = { path: ui, bytes, reason: "Sample panel contains selection and loading" };
const adopted = {
  ...decisionManifest,
  flagAllowlist: [allowance, workflowAllowance],
  sizes: [size],
};

function checkFixture(
  overrides: Record<string, unknown>,
  source = moduleSource,
  shared: { path: string; bytes: number }[] = [],
) {
  let problems: string[] = [];
  withFixture((root, write) => {
    write(ui, source);
    write(decisionsPath, JSON.stringify({ ...adopted, ...overrides }));
    write(productionSizesPath, JSON.stringify({ schemaVersion: 1, entries: shared }));
    problems = checkFrontendDecisions(root);
  });
  return problems;
}

describe("frontend decision gate", () => {
  it("accepts two distinct flags on one sized module, including a matching shared record", () => {
    expect(checkFixture({}, moduleSource, [size])).toEqual([]);
  });

  it.each([
    ["schema", { schemaVersion: 2 }, "expected schemaVersion 1"],
    ["unknown manifest key", { other: [] }, "unknown field"],
    ["retired milestones", { milestones: [] }, 'unknown field "milestones"; remove it'],
    ["allowlist shape", { flagAllowlist: {} }, "flagAllowlist must be an array"],
    ["sizes shape", { sizes: null }, "sizes must be an array"],
    ["non-object row", { sizes: [0] }, "provide an object"],
    ["keys", { sizes: [{ ...size, notes: "extra" }] }, "provide exactly path, bytes, reason"],
    ["unknown flag", { flagAllowlist: [{ ...allowance, flag: "other" }] }, "unknown flag"],
    ...[
      "src/features/../Panel.tsx",
      "src/features//Panel.tsx",
      "src/features/*/Panel.tsx",
      "src/features/Panel.test.tsx",
      "src/__tests__/Panel.tsx",
      "src/Panel.d.ts",
      "other/Panel.tsx",
    ].map(
      (path) =>
        [path, { flagAllowlist: [{ ...allowance, path }] }, "normalized production"] as const,
    ),
    ["missing file", { sizes: [{ ...size, path: hook }] }, "file is not in the production scan"],
    [
      "duplicate flag and path",
      { flagAllowlist: [allowance, allowance] },
      "duplicate rulesInside allowance",
    ],
    ["duplicate size", { sizes: [size, size] }, "duplicate size row"],
    ...[-1, 1.5, Number.MAX_SAFE_INTEGER + 1, "42"].map(
      (bytes) =>
        [
          `invalid bytes ${bytes}`,
          { sizes: [{ ...size, bytes }] },
          "non-negative safe integer",
        ] as const,
    ),
    ["missing reason", { flagAllowlist: [{ flag: "rulesInside", path: ui }] }, "missing reason"],
    ["empty reason", { sizes: [{ ...size, reason: " " }] }, "missing reason"],
    [
      "generic reason",
      { sizes: [{ ...size, reason: "Existing code." }] },
      "generic or placeholder reason",
    ],
    [
      "placeholder",
      { sizes: [{ ...size, reason: "Remove this allowance after TODO" }] },
      "generic or placeholder reason",
    ],
    ["short reason", { sizes: [{ ...size, reason: "Keep current choices" }] }, "short reason"],
  ] as const)("reports malformed input: %s", (_name, overrides, problem) => {
    const problems = checkFixture(overrides);
    expect(problems.join("\n")).toContain(problem);
    expect(problems.every((line) => line.startsWith(`${decisionsPath}:`))).toBe(true);
  });

  it("reports input errors together without parsing a broken module or evaluating findings", () => {
    expect(
      checkFixture({ schemaVersion: 2, flagAllowlist: null, sizes: null }, "function broken("),
    ).toEqual([
      `${decisionsPath}: expected schemaVersion 1`,
      `${decisionsPath}: flagAllowlist must be an array`,
      `${decisionsPath}: sizes must be an array`,
    ]);
  });

  it.each([
    [
      "unallowlisted flag",
      { flagAllowlist: [workflowAllowance] },
      moduleSource,
      "rulesInside has no allowance",
    ],
    [
      "stale flag",
      {},
      moduleSource.replace(rule, " ".repeat(rule.length)),
      "stale rulesInside allowance",
    ],
    ["missing size", { sizes: [] }, moduleSource, "missing sizes row"],
    ["stale size", { flagAllowlist: [] }, " ".repeat(bytes), "stale sizes row"],
    ["growth", {}, `${moduleSource} `, `grew from ${bytes} to ${bytes + 1} bytes`],
    [
      "shrinkage beyond the allowance",
      { sizes: [{ ...size, bytes: bytes + 513 }] },
      moduleSource,
      `shrank from ${bytes + 513} to ${bytes} bytes`,
    ],
  ] as const)("rejects %s", (_name, overrides, source, problem) => {
    const problems = checkFixture(overrides, source);
    expect(problems).toEqual([expect.stringContaining(`${ui}: ${problem}`)]);
    expect(problems[0]).toContain(decisionsPath);
  });

  it("accepts a 512-byte shrink when both records agree", () => {
    const record = { ...size, bytes: bytes + 512 };
    expect(checkFixture({ sizes: [record] }, moduleSource, [record])).toEqual([]);
  });

  it("rejects disagreement even when both records are within the allowance", () => {
    expect(checkFixture({}, moduleSource, [{ ...size, bytes: bytes + 1 }])).toEqual([
      `${ui}: ${decisionsPath} records ${bytes} bytes but ${productionSizesPath} records ${bytes + 1}; use the same byte count in both records`,
    ]);
  });
});

it("pairs tests through value imports and reports their owners", () => {
  withFixture((root, write) => {
    write(
      ui,
      `import { useWork } from '../hooks/useWork'; ${rule}\nexport function Panel() { useWork(); return <div />; }`,
    );
    write(hook, "export function useWork() { return async () => { await reload(); }; }");
    write(
      "src/features/sample/ui/Spare.tsx",
      `import type { useWork } from '../hooks/useWork'; export function Spare() { return <div />; }`,
    );
    write("src/features/sample/services/diagnostic.ts", "export function read() { return 1; }");
    const suite = [
      ["direct.test.tsx", "import { useWork } from '../features/sample/hooks/useWork.js';", 20],
      ["Panel.connected.test.tsx", "import { Panel } from '../features/sample/ui/Panel';", 10],
      ["Spare.test.tsx", "import { Spare } from '../features/sample/ui/Spare';", 40],
      ["diagnostic.test.tsx", "import { read } from '../features/sample/services/diagnostic';", 50],
      ["erased.test.tsx", "import { type useWork } from '../features/sample/hooks/useWork';", 60],
    ] as const;
    const renderBytes = Object.fromEntries(
      suite.map(([file, source, bytes]) => {
        const path = `src/__tests__/${file}`;
        write(path, source);
        return [path, file.startsWith("Panel") ? { bytes, reason: "Preserved regression" } : bytes];
      }),
    );
    write("frontend-tooling/frontend-test-types.json", JSON.stringify({ renderBytes }));
    write(
      decisionsPath,
      JSON.stringify({
        ...decisionManifest,
        flagAllowlist: [allowance],
      }),
    );

    const output: string = frontendDecisionReport(root);
    const pairLines = output.split("\n").filter((line) => line.includes("; pairs: "));
    expect(pairLines).toEqual([
      expect.stringContaining(`direct.test.tsx: 20 B; owner: none identified; pairs: ${hook}`),
      expect.stringMatching(
        new RegExp(
          `Panel\\.connected\\.test\\.tsx: 10 B; owner: ${ui} \\(\\d+ B decisions\\); pairs: ${hook}, ${ui}$`,
        ),
      ),
    ]);
    expect(output.split("\n").filter((line) => line.endsWith(" (allowlisted)"))).toEqual([
      expect.stringContaining(`${ui}:`),
    ]);
    expect(output).toContain("Paired untyped render: 2 tests, 30 B");
    expect(output).toContain(
      "diagnostic.test.tsx: 50 B; owner: src/features/sample/services/diagnostic.ts (0 B decisions)",
    );
    expect(output).toContain(
      "Spare.test.tsx: 40 B; owner: src/features/sample/ui/Spare.tsx (0 B decisions)",
    );
    expect(output).toContain("Total untyped render: 5 tests, 180 B");
    expect(output).toContain("Heaviest untyped render tests (top 5):");
  });
});

it("names a malformed manifest or an unparseable source", () => {
  withFixture((root, write) => {
    write(ui, "function broken(");
    write(
      decisionsPath,
      JSON.stringify({ ...decisionManifest, thresholds: { ...thresholds, rulesInsideBytes: -1 } }),
    );
    expect(() => frontendDecisionReport(root)).toThrow(
      `${decisionsPath}: thresholds.rulesInsideBytes`,
    );
    write(decisionsPath, JSON.stringify(decisionManifest));
    expect(() => frontendDecisionReport(root)).toThrow(`${ui}(1,17)`);
  });
});
