import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const guard = await import(pathToFileURL(resolve("scripts/check_frontend_test_types.mjs")).href);
const manifestPath = "frontend-tooling/frontend-test-types.json";
const testFile = "src/__tests__/legacy.test.ts";
const helperFile = "src/__tests__/__snapshots__/example.snap";
const readme = "src/__tests__/factories/README.md";
const renderSource = 'import "@testing-library/react";\n';
const nonRenderSource = "export {};\n".padEnd(renderSource.length);
const helperContent = Buffer.from([0xff, 0x00, 0x61]);
const bytes = Buffer.byteLength(nonRenderSource);
const oldReason = "Preserve the original regression case";
const newReason = "Cover a distinct failure case";

type ByteMap = Record<string, unknown>;

function fixture() {
  const root = mkdtempSync(resolve(tmpdir(), "pivan-frontend-test-ratchet-"));
  const write = (file: string, content: string | Buffer) => {
    const path = resolve(root, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  };
  write(testFile, nonRenderSource);
  write(helperFile, helperContent);
  const current = {
    legacy: { [testFile]: "node" } as Record<string, "node" | "dom">,
    renderBytes: {} as ByteMap,
    nonRenderBytes: { [testFile]: bytes } as ByteMap,
    helperBytes: { [helperFile]: helperContent.length } as ByteMap,
    journeys: {},
  };
  const previous = structuredClone(current);
  const inventory = () => guard.scanFrontendTests(root);
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.test", ...args],
      { cwd: root, stdio: "pipe" },
    );
  return {
    root,
    write,
    remove: (file: string) => rmSync(resolve(root, file)),
    current,
    previous,
    inventory,
    check: (): string[] => guard.frontendTestProblems(inventory(), current, previous, {}),
    seedBase: (base: Partial<typeof previous>) => {
      git("init", "-qb", "main");
      write("frontend-tooling/frontend-ownership.json", '{"owners":{}}');
      write(manifestPath, JSON.stringify(base));
      git("add", ".");
      git("commit", "-qm", "Baseline");
      git("update-ref", "refs/remotes/origin/main", "HEAD");
      write(manifestPath, JSON.stringify(current));
    },
  };
}

let repo: ReturnType<typeof fixture>;
beforeEach(() => {
  repo = fixture();
});
afterEach(() => {
  rmSync(repo.root, { recursive: true, force: true });
});

describe("non-render byte records", () => {
  it("rejects one byte of growth with the file and both sizes named", () => {
    repo.write(testFile, `${nonRenderSource} `);
    expect(repo.check()).toEqual([
      expect.stringContaining(
        `${testFile}: non-render test grew from ${bytes} B to ${bytes + 1} B`,
      ),
    ]);
  });

  it("requires a record for each untyped non-render legacy test", () => {
    delete repo.current.nonRenderBytes[testFile];
    expect(repo.check()).toEqual([
      expect.stringContaining(`${testFile}: missing non-render byte record in nonRenderBytes`),
    ]);
  });

  it.each(["typed", "deleted", "rendering", "not legacy"])(
    "retires a non-render record when the test is %s",
    (state) => {
      if (state === "typed" || state === "deleted") {
        repo.remove(testFile);
        expect(repo.check()).toContain(`${testFile}: stale legacy entry; remove it from legacy`);
      }
      if (state === "typed") repo.write("src/__tests__/legacy.repo.test.ts", nonRenderSource);
      if (state === "rendering") {
        repo.write(testFile, renderSource);
        repo.current.renderBytes[testFile] = bytes;
      } else {
        delete repo.current.legacy[testFile];
      }

      expect(repo.check()).toContain(
        `${testFile}: stale non-render byte record; remove it from nonRenderBytes`,
      );
      delete repo.current.nonRenderBytes[testFile];
      expect(repo.check()).toEqual(
        state === "not legacy" ? [expect.stringContaining(`${testFile}: new untyped test`)] : [],
      );
    },
  );

  it.each(["renderBytes", "nonRenderBytes"] as const)(
    "uses the prior file limit when the test moves to %s",
    (target) => {
      const startsRendering = target === "nonRenderBytes";
      const from = startsRendering ? "renderBytes" : "nonRenderBytes";
      const nextSource = startsRendering ? nonRenderSource : renderSource;
      delete repo.previous.nonRenderBytes[testFile];
      repo.previous[from][testFile] = { bytes, reason: oldReason };
      delete repo.current.nonRenderBytes[testFile];
      repo.current[target][testFile] = bytes;
      repo.write(testFile, nextSource);
      expect(repo.check()).toEqual([]);

      repo.write(testFile, `${nextSource} `);
      repo.current[target][testFile] = { bytes: bytes + 1, reason: oldReason };
      expect(repo.check()).toEqual([expect.stringContaining(`requires a new reason in ${target}`)]);
      repo.current[target][testFile] = { bytes: bytes + 1, reason: newReason };
      expect(repo.check()).toEqual([]);
    },
  );
});

describe("helper byte records", () => {
  it("counts raw bytes and rejects helper growth even for a binary fixture", () => {
    repo.write(helperFile, Buffer.concat([helperContent, Buffer.from([0x80])]));
    expect(repo.check()).toEqual([
      expect.stringContaining(`${helperFile}: helper grew from 3 B to 4 B`),
    ]);
  });

  it.each(["", "export {};\n"])("requires a reason to add a helper with content %j", (source) => {
    const added = "src/__tests__/factories/new-helper.ts";
    repo.write(added, source);
    expect(repo.check()).toEqual([expect.stringContaining(`${added}: missing helper byte record`)]);
    repo.current.helperBytes[added] = Buffer.byteLength(source);
    expect(repo.check()).toEqual([
      expect.stringContaining(`${added}: new helper requires a reason`),
    ]);
    repo.current.helperBytes[added] = { bytes: Buffer.byteLength(source), reason: newReason };
    expect(repo.check()).toEqual([]);
  });

  it("rejects a helper record after its path is removed", () => {
    repo.remove(helperFile);
    expect(repo.check()).toEqual([
      `${helperFile}: stale helper byte record; remove it from helperBytes`,
    ]);
    delete repo.current.helperBytes[helperFile];
    expect(repo.check()).toEqual([]);
  });

  it("rejects a helper record for a test file", () => {
    const typed = "src/__tests__/new.repo.test.ts";
    repo.write(typed, nonRenderSource);
    repo.current.helperBytes[typed] = bytes;
    expect(repo.check()).toEqual([
      `${typed}: stale helper byte record; remove it from helperBytes`,
    ]);
  });

  it("excludes only the factories README, not other README files", () => {
    const otherReadme = "src/__tests__/README.md";
    repo.write(readme, "Documentation");
    repo.write(otherReadme, "Count me");
    expect(repo.check()).toEqual([
      expect.stringContaining(`${otherReadme}: missing helper byte record`),
    ]);
    repo.current.helperBytes[readme] = 13;
    expect(repo.check()).toContain(
      `${readme}: stale helper byte record; remove it from helperBytes`,
    );
  });
});

describe.each([
  { key: "renderBytes", label: "render", file: testFile, content: renderSource },
  { key: "nonRenderBytes", label: "non-render", file: testFile, content: nonRenderSource },
  { key: "helperBytes", label: "helper", file: helperFile, content: helperContent },
] as const)("$key size and baseline rules", ({ key, label, file, content }) => {
  const original = Buffer.from(content);

  beforeEach(() => {
    if (key === "renderBytes") {
      repo.write(file, original);
      delete repo.current.nonRenderBytes[file];
      repo.current.renderBytes[file] = original.length;
    }
  });

  it.each([
    [1, `${label}${key === "helperBytes" ? "" : " test"} grew`],
    [0, ""],
    [-512, ""],
    [-513, `stale ${label} byte record in ${key}`],
  ])("checks the on-disk size at %i bytes from the record", (delta, problem) => {
    const recorded = original.length + 513;
    repo.previous[key][file] = repo.current[key][file] = recorded;
    repo.write(file, Buffer.concat([original, Buffer.alloc(513 + delta, 0x20)]));
    expect(repo.check()).toEqual(problem ? [expect.stringContaining(`${file}: ${problem}`)] : []);
  });

  it.each([
    -1,
    0.5,
    "3",
    null,
    { bytes: original.length },
    { bytes: original.length, reason: " " },
  ])("rejects an invalid entry %j", (entry) => {
    repo.current[key][file] = entry;
    expect(repo.check()).toEqual([`${file}: invalid ${label} byte record in ${key}`]);
  });

  it("requires a different reason even when the new size is recorded exactly", () => {
    const larger = Buffer.concat([original, Buffer.from(" ")]);
    repo.previous[key][file] = { bytes: original.length, reason: oldReason };
    repo.write(file, larger);
    for (const entry of [larger.length, { bytes: larger.length, reason: oldReason }]) {
      repo.current[key][file] = entry;
      expect(repo.check()).toEqual([
        expect.stringContaining(
          `${file}: raising the ${label} byte limit requires a new reason in ${key}`,
        ),
      ]);
    }
    repo.current[key][file] = { bytes: larger.length, reason: newReason };
    expect(repo.check()).toEqual([]);
  });

  it("requires the map in the current manifest", () => {
    repo.seedBase(repo.previous);
    const manifest: Partial<typeof repo.current> = { ...repo.current };
    delete manifest[key];
    repo.write(manifestPath, JSON.stringify(manifest));
    const diagnostic =
      key === "renderBytes"
        ? "expected legacy, renderBytes and journeys"
        : `expected ${key} to be an object`;
    expect(() => guard.checkFrontendTests(repo.root)).toThrow(diagnostic);
  });
});

it("accepts an old merge-base with milestones and still rejects growth", () => {
  const { legacy, renderBytes, journeys } = repo.previous;
  const baseline = {
    legacy,
    renderBytes,
    journeys,
    milestones: [
      { name: "Fixture", date: "2026-12-14", slices: "A", untypedRenderBytes: 0, testProdRatio: 1 },
    ],
  };
  repo.seedBase(baseline);
  expect(guard.checkFrontendTests(repo.root)).toEqual([]);
  repo.write(testFile, `${nonRenderSource} `);
  repo.write(helperFile, Buffer.from([0xff, 0x00, 0x61, 0x00]));
  expect(guard.checkFrontendTests(repo.root)).toEqual([
    expect.stringContaining(`${testFile}: non-render test grew`),
    expect.stringContaining(`${helperFile}: helper grew`),
  ]);
});

it.each(["nonRenderBytes", "helperBytes"] as const)(
  "does not waive the present base map when only %s is absent",
  (absent) => {
    const base: Partial<typeof repo.previous> = { ...repo.previous };
    delete base[absent];
    const [present, file, grown] =
      absent === "helperBytes"
        ? (["nonRenderBytes", testFile, Buffer.from(`${nonRenderSource} `)] as const)
        : (["helperBytes", helperFile, Buffer.concat([helperContent, Buffer.from(" ")])] as const);
    repo.write(file, grown);
    repo.current[present][file] = grown.length;
    repo.seedBase(base);
    expect(guard.checkFrontendTests(repo.root)).toEqual([
      expect.stringContaining(`${file}: raising the`),
    ]);
  },
);

it("includes helpers in the ratio, but not the excluded README", () => {
  repo.write(readme, "Notes");
  repo.write("src/example.ts", " ".repeat(bytes));
  const report: string = guard.frontendTestReport(repo.inventory(), repo.current);
  expect(report.split("\n")).toEqual(
    expect.arrayContaining([
      `Test files: 1 files, ${bytes} B`,
      "Helpers: 1 files, 3 B",
      `Tests incl. helpers: 2 files, ${bytes + 3} B`,
      `Excluded: ${readme}, 5 B`,
      `Production: ${bytes} B; test/prod ratio: ${((bytes + 3) / bytes).toFixed(2)}`,
    ]),
  );
});

it.each([
  ["src/__tests__/link.repo.test.ts", "test files"],
  ["src/__tests__/link.ts", "helpers"],
])("rejects %s instead of silently omitting its bytes", (link, kind) => {
  symlinkSync(resolve(repo.root, testFile), resolve(repo.root, link));
  expect(repo.inventory).toThrow(`${link}: ${kind} must not be symbolic links`);
});
