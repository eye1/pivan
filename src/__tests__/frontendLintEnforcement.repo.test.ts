import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";
import { scripts } from "../../package.json";

const eslint = new ESLint();
const productionPath = "src/App.tsx";
const reasonRule = "inline-directives/require-disable-reason";
const floatingRule = "@typescript-eslint/no-floating-promises";
const missedCase = `export function label(value: 'a' | 'b'): string {
  switch (value) {
    case 'a': return 'A';
  }
  throw new Error('Unmatched value');
}`;

async function lint(code: string, filePath = productionPath) {
  const [result] = await eslint.lintText(code, { filePath });
  expect(result.fatalErrorCount).toBe(0);
  return result.messages;
}

const errorFor = (ruleId: string) => expect.objectContaining({ ruleId, severity: 2 });

function cognitiveComplexityProbe(extraBranches: number) {
  const nested = Array.from({ length: 10 }, (_, i) => `if (flags[${i}]) {`).join("\n");
  const flat = Array.from(
    { length: extraBranches },
    (_, i) => `if (flags[${10 + i}]) return ${i + 1};`,
  ).join("\n");
  return `export function probe(flags: boolean[]) {
    ${nested} return -1; ${"}".repeat(10)}
    ${flat}
    return 0;
  }`;
}

describe("production lint with the TypeScript project", () => {
  beforeAll(async () => {
    expect(await lint("export {};")).toEqual([]);
  }, 20_000);

  it.each([
    [
      floatingRule,
      "Promise.resolve('result');",
      "export async function result() { await Promise.resolve('result'); }",
    ],
    [
      "@typescript-eslint/no-misused-promises",
      "export const Button = () => <button onClick={async () => { await Promise.resolve(); }} />;",
      `async function save() {
        try { await Promise.resolve(); } catch (error) { console.error(error); }
      }
      export const Button = () => <button onClick={() => void save()} />;`,
    ],
    [
      "@typescript-eslint/switch-exhaustiveness-check",
      missedCase,
      missedCase
        .replace("case 'a': return 'A';", "case 'a': return 'A'; default: return 'B';")
        .replace("throw new Error('Unmatched value');", ""),
    ],
  ])("rejects %s and accepts the corresponding control", async (rule, rejected, accepted) => {
    expect(await lint(rejected)).toEqual([errorFor(rule)]);
    expect(await lint(accepted)).toEqual([]);
  });

  it("rejects cognitive complexity 61 and accepts 60", async () => {
    expect(await lint(cognitiveComplexityProbe(6))).toEqual([
      expect.objectContaining({
        ruleId: "sonarjs/cognitive-complexity",
        severity: 2,
        message: expect.stringContaining("from 61 to the 60 allowed"),
      }),
    ]);
    expect(await lint(cognitiveComplexityProbe(5))).toEqual([]);
  });

  it("accepts intentionally detached work with an error handler", async () => {
    expect(
      await lint("void Promise.resolve().catch((error: unknown) => console.error(error));"),
    ).toEqual([]);
  });

  it("covers Pi extension TypeScript but not test or demo TypeScript", async () => {
    const code = "Promise.resolve();";
    expect(await lint(code, "src/piExtensions/toolBoundaryBaseline.ts")).toEqual([
      errorFor(floatingRule),
    ]);
    expect(await lint(code, "src/__tests__/frontendLintEnforcement.repo.test.ts")).toEqual([]);
    expect(await lint(code, "demo/mocks/typed-lint-probe.ts")).toEqual([]);
  });
});

describe("source lint severity and inline directives", () => {
  it.each([
    ["block", "/* eslint-disable @typescript-eslint/no-unused-vars%s */\nconst unused = 1;"],
    ["line", "const unused = 1; // eslint-disable-line @typescript-eslint/no-unused-vars%s"],
    [
      "next line",
      "// eslint-disable-next-line @typescript-eslint/no-unused-vars%s\nconst unused = 1;",
    ],
    ["blanket block", "/* eslint-disable%s */\nconst unused = 1;"],
    ["blanket line", "const unused = 1; // eslint-disable-line%s"],
    [
      "block next line",
      "/* eslint-disable-next-line @typescript-eslint/no-unused-vars%s */\nconst unused = 1;",
    ],
  ])("requires a reason for a %s disable", async (_label, source) => {
    expect(await lint(source.replace("%s", ""))).toEqual([errorFor(reasonRule)]);
    expect(await lint(source.replace("%s", " --  "))).toEqual([errorFor(reasonRule)]);
    expect(await lint(source.replace("%s", " -- Deliberately keep this fixture unused"))).toEqual(
      [],
    );
  });

  it("fails a reasoned but unused disable at error severity", async () => {
    const directive =
      "// eslint-disable-next-line @typescript-eslint/no-unused-vars -- show unused reporting\n";
    expect(await lint(`${directive}export const used = 1;`)).toEqual([
      expect.objectContaining({
        severity: 2,
        message: expect.stringContaining("Unused eslint-disable directive"),
      }),
    ]);
    expect(await lint(`${directive}const unused = 1;`)).toEqual([]);
  });

  it("still emits hook warnings and sets a zero-warning limit in the actual lint script", async () => {
    const source = `import { useEffect } from 'react';
      export function Probe({ value }: { value: string }) {
        useEffect(() => { console.log(value); }, []);
        return null;
      }`;
    const hookFile = "src/surfaces/EditorArea.tsx";
    expect(await lint(source, hookFile)).toEqual([
      expect.objectContaining({ ruleId: "react-hooks/exhaustive-deps", severity: 1 }),
    ]);
    expect(await lint(source.replace("[]", "[value]"), hookFile)).toEqual([]);
    expect(scripts.lint).toMatch(
      /(?:^|&&\s*)eslint --max-warnings=0 src\/ "scripts\/\*\*\/\*\.mjs"$/u,
    );
  });
});
