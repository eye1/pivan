// @vitest-environment node
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import type { TestSpecification, Vitest } from "vitest/node";
import FrontendSequencer, {
  bodySeconds,
  estimatedSeconds,
} from "../../frontend-tooling/vitest-sequencer";

function partition(names: string[], index: number, count = 3, root = "/checkout") {
  const sequencer = new FrontendSequencer({ config: { root, shard: { index, count } } } as Vitest);
  const files = names.map(
    (name) =>
      ({
        moduleId: `${root}/src/__tests__/${name}`,
        project: { name: name.endsWith(".tsx") ? "dom" : "node" },
      }) as TestSpecification,
  );
  return sequencer
    .shard(files)
    .then((batch) => batch.map((spec) => spec.moduleId.slice(root.length)));
}

describe("frontend cost-aware distribution", () => {
  it("uses current hints and creates balanced, complete shards independent of input order and root", async () => {
    const missingHints = Object.keys(bodySeconds).filter(
      (path) => !existsSync(resolve(process.cwd(), path)),
    );
    expect(missingHints, "remove or refresh timing hints for renamed/deleted files").toEqual([]);
    const names = [
      "devLauncher.repo.test.ts",
      "TaskResources.component.test.tsx",
      ...Array.from({ length: 120 }, (_, index) => `new-${index}.test.tsx`),
    ];
    for (const count of [2, 3]) {
      const indices = Array.from({ length: count }, (_, index) => index + 1);
      const batches = await Promise.all(indices.map((index) => partition(names, index, count)));
      expect(batches.every((batch) => batch.length > 0)).toBe(true);
      const files = batches.flat();
      expect(new Set(files).size).toBe(names.length);
      expect(files.sort()).toEqual(names.map((name) => `/src/__tests__/${name}`).sort());
      for (const index of indices) {
        expect(await partition([...names].reverse(), index, count, "/other checkout")).toEqual(
          batches[index - 1],
        );
      }
      const loads = batches.map((batch) =>
        batch.reduce(
          (sum, file) =>
            sum + estimatedSeconds(file.slice(1), file.endsWith(".tsx") ? "dom" : "node"),
          0,
        ),
      );
      expect(Math.max(...loads) - Math.min(...loads)).toBeLessThan(1.2);
    }
  });

  it("does not fabricate work for empty shards and supports Vitest's shard count", async () => {
    expect(await partition([], 1)).toEqual([]);
    const names = ["one.test.ts", "two.test.ts"];
    const batches = await Promise.all([1, 2, 3].map((index) => partition(names, index, 3)));
    expect(batches.flat()).toHaveLength(2);
    expect(batches.filter((batch) => batch.length === 0)).toHaveLength(1);
  });
});

const sourceRoot = process.cwd();
const cli = resolve(sourceRoot, "node_modules/vitest/vitest.mjs");
const config = resolve(sourceRoot, "vitest.config.ts");

function fixture() {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), "pivan-vitest-distribution-")));
  const tests = resolve(root, "src/__tests__");
  mkdirSync(tests, { recursive: true });
  writeFileSync(
    resolve(tests, "setup.ts"),
    `import ${JSON.stringify(pathToFileURL(resolve(sourceRoot, "src/__tests__/setup.ts")).href)};`,
  );
  const nodeFile = resolve(tests, "frontendTestDiscovery.test.ts");
  const domFile = resolve(tests, "new-component.test.tsx");
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.startsWith("VITEST")) delete env[key];
  const run = (...args: string[]) =>
    spawnSync(process.execPath, [cli, ...args, "--root", root, "--config", config], {
      cwd: sourceRoot,
      env,
      encoding: "utf8",
      timeout: 30_000,
    });
  return { root, tests, nodeFile, domFile, run, env };
}

it("actual CLI keeps default-full/new-file enrollment, isolation, cleanup and failure/empty semantics", () => {
  const f = fixture();
  try {
    const selectorCheck = `expect(() => console.warn('Selector unknown returned a different result when called with the same parameters.')).toThrow('Redux selector stability warning');`;
    writeFileSync(
      f.nodeFile,
      `import { test, expect, vi, beforeAll } from 'vitest';
       const initialized = vi.fn();
       beforeAll(() => initialized('setup'));
       test('pure node', () => {
         expect(typeof document).toBe('undefined'); ${selectorCheck}
         expect(initialized).toHaveBeenCalledExactlyOnceWith('setup');
       });`,
    );
    writeFileSync(
      f.domFile,
      `import { test, expect } from 'vitest';
       import { render } from ${JSON.stringify(resolve(sourceRoot, "node_modules/@testing-library/react/dist/index.js"))};
       import { createElement } from ${JSON.stringify(resolve(sourceRoot, "node_modules/react/index.js"))};
       test('DOM and matchers', () => {
         expect(typeof document).toBe('object'); ${selectorCheck}
         expect(HTMLCanvasElement.prototype.getContext).toBeDefined();
         render(createElement('button', null, 'hello'));
         expect(document.querySelector('button')).toBeInTheDocument();
       });
       test('DOM cleanup between tests', () => { expect(document.querySelector('button')).toBeNull(); });`,
    );
    writeFileSync(
      resolve(f.tests, "new-isolation.test.ts"),
      `import { test, expect } from 'vitest';
       test('file isolation', () => { expect(globalThis.__distributionLeak).toBeUndefined(); globalThis.__distributionLeak = true; });`,
    );
    writeFileSync(
      resolve(f.tests, "new-isolation-2.test.ts"),
      `import { test, expect } from 'vitest';
       test('file isolation again', () => { expect(globalThis.__distributionLeak).toBeUndefined(); globalThis.__distributionLeak = true; });`,
    );
    const listed = f.run("list", "--filesOnly", "--json");
    expect(listed.status, listed.stdout + listed.stderr).toBe(0);
    const full = JSON.parse(listed.stdout) as { file: string; projectName: string }[];
    expect(full).toHaveLength(4);
    expect(full.filter((spec) => spec.projectName === "node")).toHaveLength(1);
    const execute = (...args: string[]) => {
      const report = resolve(f.root, "result.json");
      const result = f.run("run", "--reporter=json", `--outputFile=${report}`, ...args);
      const contents = readFileSync(report, "utf8");
      expect(result.status, result.stdout + result.stderr + contents).toBe(0);
      return JSON.parse(contents) as {
        numPassedTests: number;
        testResults: { name: string }[];
      };
    };
    expect(execute().numPassedTests).toBe(5);
    const shards = [1, 2, 3].map((index) => execute(`--shard=${index}/3`));
    expect(shards.every((shard) => shard.numPassedTests > 0)).toBe(true);
    expect(shards.reduce((sum, shard) => sum + shard.numPassedTests, 0)).toBe(5);
    const names = shards.flatMap((shard) => shard.testResults.map((spec) => spec.name));
    expect(names.sort()).toEqual(full.map((spec) => spec.file).sort());
    expect(new Set(names).size).toBe(4);
    writeFileSync(
      f.nodeFile,
      `import { test, expect } from 'vitest'; test('red', () => expect(1).toBe(2));`,
    );
    const red = f.run("run", f.nodeFile);
    expect(red.status, red.stdout + red.stderr).toBe(1);
    expect(red.stdout + red.stderr).toContain("AssertionError");
    expect(f.run("run", "missing-test-file").status).toBe(1);
    writeFileSync(
      f.nodeFile,
      `import { test } from 'vitest'; test.skip('explicit skip', () => {});`,
    );
    const skipped = f.run("run", f.nodeFile);
    expect(skipped.status).toBe(0);
    expect(skipped.stdout).toContain("skipped");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 60_000);

it("the real Vitest projects collect each typed suffix once, in its declared environment", () => {
  const f = fixture();
  try {
    const namesByProject = {
      node: ["parse.rules.test.ts", "cancel.flow.test.ts", "lint.repo.test.ts"],
      dom: ["open.journey.test.tsx", "focus.ui.test.tsx", "tab.ui.test.ts"],
    };
    for (const [project, names] of Object.entries(namesByProject)) {
      for (const name of names) {
        writeFileSync(
          resolve(f.tests, name),
          `import { test, expect } from 'vitest'; test('environment', () => expect(typeof document).toBe('${project === "node" ? "undefined" : "object"}'));`,
        );
      }
      const listed = f.run("list", "--filesOnly", "--json", "--project", project);
      expect(listed.status, listed.stdout + listed.stderr).toBe(0);
      const files = JSON.parse(listed.stdout) as { file: string }[];
      expect(files.map(({ file }) => file).sort()).toEqual(
        names.map((name) => resolve(f.tests, name)).sort(),
      );
      const executed = f.run("run", "--project", project);
      expect(executed.status, executed.stdout + executed.stderr).toBe(0);
    }
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);

it("actual cancelled CLI exits unsuccessfully, never reports the hanging test as passed", async () => {
  const f = fixture();
  try {
    writeFileSync(
      f.nodeFile,
      `import { test } from 'vitest';
      test('cancelled', async () => { process.stdout.write('distribution-ready\\n'); await new Promise(() => {}); }, 30000);`,
    );
    const child = spawn(process.execPath, [cli, "run", "--root", f.root, "--config", config], {
      cwd: sourceRoot,
      env: f.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    let cancelled = false;
    const watchdog = setTimeout(() => child.kill("SIGKILL"), 15_000);
    child.stdout.on("data", (data) => {
      output += data.toString();
      if (output.includes("distribution-ready") && !cancelled) {
        cancelled = true;
        child.kill("SIGTERM");
      }
    });
    child.stderr.on("data", (data) => {
      output += data.toString();
    });
    const outcome = await new Promise<{ code: number | null; signal: string | null }>(
      (resolve, reject) => {
        child.on("error", reject);
        child.on("close", (code, signal) => resolve({ code, signal }));
      },
    ).finally(() => clearTimeout(watchdog));
    expect(cancelled, output).toBe(true);
    expect(outcome.code === 0 && outcome.signal === null, output).toBe(false);
    expect(output).not.toMatch(/1 passed/);
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 20_000);

it("shipped guard rejects real named, anonymous, late and input instability without muting ordinary warnings", () => {
  const f = fixture();
  const modulePath = (path: string) => JSON.stringify(resolve(sourceRoot, path));
  try {
    const inputCheck = `
      const selector = createSelector([() => [1]], (items) => items.length,
        { devModeChecks: { inputStabilityCheck: 'always' } });
      expect(() => selector({})).toThrow('Redux selector stability warning');`;
    writeFileSync(
      f.nodeFile,
      `
      import { test, expect } from 'vitest';
      import { createSelector } from ${modulePath("node_modules/reselect/dist/reselect.mjs")};
      test('Node input-selector diagnostic', () => { ${inputCheck} });
      test('diagnostic names and negative matching', () => {
        for (const name of ['unknown', 'selectNamed', 'bound selectNamed']) {
          expect(() => console.warn('Selector ' + name + ' returned a different result when called with the same parameters. details'))
            .toThrow('Selector ' + name);
        }
        console.warn('Selector ordinary returned a different result for different parameters', { detail: 'retained' });
        console.warn('The result function returned its own inputs without modification.');
        console.warn();
      });`,
    );
    writeFileSync(
      f.domFile,
      `
      import { test, expect } from 'vitest';
      import { useSelector, shallowEqual } from ${modulePath("node_modules/react-redux/dist/react-redux.mjs")};
      import { act } from ${modulePath("node_modules/@testing-library/react/dist/index.js")};
      import { createSelector } from ${modulePath("node_modules/reselect/dist/reselect.mjs")};
      import { renderHookWithProviders } from ${modulePath("src/__tests__/test-utils.tsx")};
      import { sessionConnecting } from ${modulePath("src/features/session-interaction/state/piRpcSlice.ts")};
      test('real named unstable selector', () => {
        function selectNamedUnstable() { return [1]; }
        expect(() => renderHookWithProviders(() => useSelector(selectNamedUnstable)))
          .toThrow('Selector selectNamedUnstable returned a different result');
      });
      test('real anonymous unstable selector', () => {
        expect(() => renderHookWithProviders(() => useSelector(() => [1])))
          .toThrow('Redux selector stability warning');
      });
      test('stable at mount, unstable after dispatch', () => {
        const selectLate = (state) => state.piRpc.sessions.late ? [1] : null;
        const { store, result } = renderHookWithProviders(() => useSelector(selectLate));
        expect(result.current).toBeNull();
        expect(() => act(() => store.dispatch(sessionConnecting('late'))))
          .toThrow('Redux selector stability warning');
      });
      test('stable selector and equality-function controls across new roots', () => {
        const { store, result } = renderHookWithProviders(() => useSelector((state) => state.piRpc));
        for (const id of ['one', 'two']) {
          const before = store.getState();
          act(() => store.dispatch(sessionConnecting(id)));
          expect(store.getState()).not.toBe(before);
          expect(result.current.sessions[id]).toBeDefined();
        }
        const equal = renderHookWithProviders(() => useSelector(() => [1], shallowEqual));
        act(() => equal.store.dispatch(sessionConnecting('three')));
        expect(equal.result.current).toEqual([1]);
        console.warn('ordinary DOM warning', { detail: 'retained' });
      });
      test('DOM input-selector diagnostic', () => { ${inputCheck} });`,
    );
    const result = f.run("run", "--silent=false");
    const output = result.stdout + result.stderr;
    expect(result.status, output).toBe(0);
    expect(output).toContain("7 passed");
    expect(output).toContain(
      "Selector ordinary returned a different result for different parameters",
    );
    expect(output).toContain("The result function returned its own inputs without modification.");
    expect(output).toContain("ordinary DOM warning");
    expect(output).toContain("retained");
  } finally {
    rmSync(f.root, { recursive: true, force: true });
  }
}, 30_000);
