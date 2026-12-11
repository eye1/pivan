import { describe, test, expect } from "vitest";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, resolve, dirname } from "node:path";

const SRC_DIR = resolve(__dirname, "..");
const APP_CSS_PATH = join(SRC_DIR, "App.css");

const DYNAMIC_CLASSES = [
  {
    name: "pi-tool-detail-code",
    reason: "Pi tool and activity feed entries build pi-tool-detail-${detailKind}.",
  },
  {
    name: "monaco-editor-background",
    reason: "Monaco renders this element inside the editor pane.",
  },
  {
    name: "tab-general",
    reason: "TaskCockpitPane builds tab-${activeCockpitTab} for the General panel.",
  },
  {
    name: "read-only-diff-old-side",
    reason: "DiffTable builds read-only-diff-${side}-side for the old column.",
  },
  {
    name: "read-only-diff-new-side",
    reason: "DiffTable builds read-only-diff-${side}-side for the new column.",
  },
];

function readCssWithImports(path: string, seen = new Set<string>()): string {
  const resolvedPath = resolve(path);
  if (seen.has(resolvedPath)) return "";
  seen.add(resolvedPath);

  const css = readFileSync(resolvedPath, "utf-8");
  const importRegex = /@import\s+["'](.+?)["'];/g;
  const importedCss: string[] = [];
  let match;
  while ((match = importRegex.exec(css)) !== null) {
    importedCss.push(readCssWithImports(resolve(dirname(resolvedPath), match[1]), seen));
  }

  return [css, ...importedCss].join("\n");
}

function extractClassNames(css: string): string[] {
  const seen = new Set<string>();
  const classRegex = /\.([a-zA-Z_][\w-]*)/g;
  let match;
  while ((match = classRegex.exec(css)) !== null) {
    seen.add(match[1]);
  }
  return [...seen].sort();
}

function collectProductionTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry.startsWith(".")) continue;
    if (entry === "node_modules") continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry !== "__tests__") results.push(...collectProductionTsFiles(full));
    } else if (st.isFile() && !/\.(?:test|spec)\./.test(entry)) {
      const ext = extname(entry);
      if (ext === ".tsx" || ext === ".ts") {
        results.push(full);
      }
    }
  }
  return results;
}

function classUsedInFiles(className: string, contents: readonly string[]): boolean {
  const regex = new RegExp(
    `(?:className|class|(?:["'\\\`]))[^"'\`]*\\b${escapeRegex(className)}\\b`,
  );
  return contents.some((content) => content.includes(className) && regex.test(content));
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findUnusedClasses(classes: readonly string[], srcDir: string): string[] {
  const contents = collectProductionTsFiles(srcDir).map((file) => readFileSync(file, "utf-8"));
  return classes.filter(
    (cls) => !DYNAMIC_CLASSES.some(({ name }) => name === cls) && !classUsedInFiles(cls, contents),
  );
}

describe("App.css dead-class detection", () => {
  test.each([
    ["active", ['className="active"'], true],
    ["active", ['className="inactive"'], false],
    ["active", ['"active"'], true],
    ["active", ["'active-ish'"], true],
    ["active", ['className="act', 'ive"'], false],
    ["prefix-active", ["className={`prefix-${value}`}"], false],
    ["active", ['// "active"'], true],
    ["active", [""], false],
  ] as const)("preserves literal matcher semantics: %s / %j", (name, contents, expected) => {
    expect(classUsedInFiles(name, contents)).toBe(expected);
  });

  test.each([
    [
      "test directory fixture",
      ".orphan {} .demo-live-token {}",
      "feature/__tests__/fixtures/setup.ts",
    ],
    ["test filename", ".orphan {} .demo-live-token {}", "feature/panel.test.tsx"],
    ["spec filename", ".orphan {} .demo-live-token {}", "feature/panel.spec.ts"],
    ["selector-list sibling", ".orphan, .demo-live-token {}", null],
    ["compound class", ".orphan.demo-live-token {}", null],
    ["descendant class", ".orphan .demo-live-token {}", null],
  ] as const)("reports the orphan despite a %s", (_name, css, ignoredPath) => {
    const srcDir = mkdtempSync(join(tmpdir(), "pivan-css-guard-"));
    try {
      mkdirSync(join(srcDir, "demo"));
      writeFileSync(join(srcDir, "demo", "Scene.tsx"), 'className="demo-live-token"');
      if (ignoredPath) {
        const path = join(srcDir, ignoredPath);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, '"orphan"');
      }
      expect(findUnusedClasses(extractClassNames(css), srcDir)).toEqual(["orphan"]);
    } finally {
      rmSync(srcDir, { recursive: true, force: true });
    }
  });

  test("no unused CSS classes in App.css", () => {
    const css = readCssWithImports(APP_CSS_PATH);

    const allClasses = extractClassNames(css);
    const unused = findUnusedClasses(allClasses, SRC_DIR);

    if (unused.length > 0) {
      const report = [
        `Found ${unused.length} unused CSS class(es) in App.css:`,
        ...unused.map((c) => `  - .${c}`),
        "",
        "Remove the dead selectors, reference them in production TypeScript, or document dynamic usage in DYNAMIC_CLASSES.",
      ].join("\n");
      expect.fail(report);
    } else {
      expect(unused).toHaveLength(0);
      expect(allClasses.length).toBeGreaterThan(150);
    }
  }, 15000);
});
