import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";
import { expect, it } from "vitest";

it.each([false, true])(
  "includes every frontend test in TypeScript with case-sensitive filenames = %s",
  (useCaseSensitiveFileNames) => {
    const config = ts.readConfigFile("tsconfig.json", ts.sys.readFile);
    expect(config.error).toBeUndefined();
    const parsed = ts.parseJsonConfigFileContent(
      config.config,
      { ...ts.sys, useCaseSensitiveFileNames },
      process.cwd(),
    );
    expect(parsed.errors).toEqual([]);
    expect(parsed.options.noCheck, "A12: Remove noCheck from tsconfig.json.").not.toBe(true);

    const testFiles = ts.sys.readDirectory(resolve("src"), [".ts", ".tsx"], undefined, [
      "__tests__/**/*",
      "**/*.test.ts",
      "**/*.test.tsx",
      "**/*.spec.ts",
      "**/*.spec.tsx",
    ]);
    expect(testFiles.length).toBeGreaterThan(0);
    const roots = new Set(parsed.fileNames.map((file) => resolve(file)));
    const excluded = testFiles.filter((file) => !roots.has(resolve(file)));
    expect(
      excluded.length,
      `A12: Include all frontend tests in tsconfig.json. Missing: ${excluded.slice(0, 3).join(", ")}`,
    ).toBe(0);
  },
);

const guard = await import(pathToFileURL(resolve("scripts/check_frontend_test_types.mjs")).href);
const renderFile = "src/__tests__/component.test.tsx";
const renderSource = 'import { render } from "@testing-library/react";\n';

function testTypeFixture() {
  const root = mkdtempSync(resolve(tmpdir(), "pivan-frontend-test-types-"));
  const write = (file: string, text: string) => {
    const path = resolve(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  };
  write(renderFile, renderSource);
  const current = {
    legacy: { [renderFile]: "dom" } as Record<string, string>,
    renderBytes: { [renderFile]: Buffer.byteLength(renderSource) } as Record<
      string,
      number | { bytes: number; reason: string }
    >,
    journeys: {} as Record<string, string>,
    milestones: [],
  };
  const previous = structuredClone(current);
  return {
    root,
    write,
    current,
    previous,
    check: (): string[] =>
      guard.frontendTestProblems(guard.scanFrontendTests(root), current, previous, { editor: {} }),
  };
}

type TestTypeFixture = ReturnType<typeof testTypeFixture>;

function withTestTypeFixture(run: (fixture: TestTypeFixture) => void) {
  const fixture = testTypeFixture();
  try {
    run(fixture);
  } finally {
    rmSync(fixture.root, { recursive: true, force: true });
  }
}

it("accepts exact legacy sizes, typed files and registered journeys", () => {
  withTestTypeFixture(({ write, current, check }) => {
    write("src/__tests__/decode.rules.test.ts", "export {};\n");
    const journey = "src/__tests__/open.journey.test.tsx";
    write(journey, 'import "@testing-library/react";\n');
    current.journeys[journey] = "editor";
    expect(check()).toEqual([]);
  });
});

it("reports render growth, and requires a reason even when the new size is recorded", () => {
  withTestTypeFixture(({ write, current, check }) => {
    const bytes = Buffer.byteLength(renderSource) + 1;
    write(renderFile, `${renderSource} `);
    expect(check()).toEqual([expect.stringContaining(`${renderFile}: render test grew`)]);
    current.renderBytes[renderFile] = bytes;
    expect(check()).toEqual([
      expect.stringContaining(`${renderFile}: raising the render byte limit`),
    ]);
    current.renderBytes[renderFile] = { bytes, reason: "Preserve a unique wiring assertion" };
    expect(check()).toEqual([]);
  });
});

it("flags a stale size until the recorded limit is lowered", () => {
  withTestTypeFixture(({ write, current, previous, check }) => {
    const bytes = Buffer.byteLength(renderSource);
    current.renderBytes[renderFile] = bytes + 1;
    previous.renderBytes[renderFile] = bytes + 1;
    write(renderFile, renderSource);
    expect(check()).toEqual([expect.stringContaining(`${renderFile}: stale render byte record`)]);
    current.renderBytes[renderFile] = bytes;
    expect(check()).toEqual([]);
  });
});

it("flags legacy and render records left behind by a typed rename", () => {
  withTestTypeFixture(({ root, write, current, check }) => {
    rmSync(resolve(root, renderFile));
    write("src/__tests__/component.ui.test.tsx", renderSource);
    expect(check()).toEqual([
      expect.stringContaining(`${renderFile}: stale legacy entry`),
      expect.stringContaining(`${renderFile}: stale render byte record`),
    ]);
    delete current.legacy[renderFile];
    delete current.renderBytes[renderFile];
    expect(check()).toEqual([]);
  });
});

it("rejects a new untyped file, even when it uses a legacy infix", () => {
  withTestTypeFixture(({ write, check }) => {
    const file = "src/__tests__/fresh.connected.test.ts";
    write(file, "export {};\n");
    expect(check()).toEqual([expect.stringContaining(`${file}: new untyped test`)]);
  });
});

it("does not let the manifest add a fresh path to the legacy Node list", () => {
  withTestTypeFixture(({ write, current, check }) => {
    const file = "src/__tests__/new-node.test.ts";
    write(file, "export {};\n");
    current.legacy[file] = "node";
    expect(check()).toEqual([expect.stringContaining(`${file}: legacy Node list growth`)]);
  });
});

it.each([
  ["unregistered journey", undefined],
  ["unknown journey feature", "does-not-own-anything"],
])("names the file for an %s", (message, feature) => {
  withTestTypeFixture(({ write, current, check }) => {
    const file = "src/__tests__/open.journey.test.tsx";
    write(file, "export {};\n");
    if (feature) current.journeys[file] = feature;
    expect(check()).toEqual([expect.stringContaining(`${file}: ${message}`)]);
  });
});

it("names the journey above a feature's cap", () => {
  withTestTypeFixture(({ write, current, check }) => {
    const names = [1, 2, 3, 4].map((n) => `src/__tests__/open-${n}.journey.test.tsx`);
    for (const file of names) {
      write(file, "export {};\n");
      current.journeys[file] = "editor";
    }
    expect(check()).toEqual([expect.stringContaining(`${names[3]}: journey cap exceeded`)]);
  });
});

it("rejects a typed test that overrides its environment or uses an incompatible extension", () => {
  withTestTypeFixture(({ write, check }) => {
    const rules = "src/__tests__/browser.rules.test.ts";
    const repo = "src/__tests__/format.repo.test.tsx";
    write(rules, "// @vitest-environment jsdom\nexport {};\n");
    write(repo, "export {};\n");
    expect(check()).toEqual([
      expect.stringContaining(`${rules}: rules tests run in node`),
      expect.stringContaining(`${repo}: repo tests must use .ts`),
    ]);
  });
});
