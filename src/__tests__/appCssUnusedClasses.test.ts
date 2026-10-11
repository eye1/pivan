import { describe, test, expect } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname, resolve, dirname } from "node:path";

const SRC_DIR = resolve(__dirname, "..");
const APP_CSS_PATH = join(SRC_DIR, "App.css");

/**
 * Extract all distinct class names from a CSS string.
 * Handles: .class, .class:hover, .class::after, .parent .child
 * Strips pseudo-classes/elements and bracket attribute selectors.
 */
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
  // Match `.` followed by a CSS identifier
  const classRegex = /\.([a-zA-Z_][\w-]*)/g;
  let match;
  while ((match = classRegex.exec(css)) !== null) {
    seen.add(match[1]);
  }
  return [...seen].sort();
}

/** Find all .tsx and .ts files under a directory (recursive). */
function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (entry.startsWith(".")) continue;
    if (entry === "node_modules") continue;
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (st.isFile()) {
      const ext = extname(entry);
      if (ext === ".tsx" || ext === ".ts") {
        results.push(full);
      }
    }
  }
  return results;
}

/**
 * Returns true if `className` appears as a word in the content.
 * Uses a regex with start/end boundaries to avoid matching substrings.
 *
 * Only matches literal class names. Template literals like
 * `prefix-${variable}` are NOT detected — classes built this way
 * should be refactored to explicit literals so static analysis works.
 */
function classUsedInFiles(className: string, contents: readonly string[]): boolean {
  const regex = new RegExp(
    `(?:className|class|(?:["'\\\`]))[^"'\`]*\\b${escapeRegex(className)}\\b`,
  );
  // A literal match is necessary for this unchanged regex to match. Avoid expensive
  // scans of large source/test files that cannot contain the requested class.
  return contents.some((content) => content.includes(className) && regex.test(content));
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Find all compound-selector parent classes in CSS: .parentA .childB, .parentA > .childB */
function findCompoundParents(css: string): Map<string, Set<string>> {
  // Maps parent class → set of child classes it scopes
  const parents = new Map<string, Set<string>>();
  // For each rule block, find compound class selectors
  const blockRegex = /([^{]+)\{/g;
  let blockMatch;
  while ((blockMatch = blockRegex.exec(css)) !== null) {
    const selector = blockMatch[1].trim();
    const classNames = [...selector.matchAll(/\.([a-zA-Z_][\w-]*)/g)].map((m) => m[1]);
    if (classNames.length >= 2) {
      // The first class(es) up to the last are parents, the last is the child
      const child = classNames[classNames.length - 1];
      for (let i = 0; i < classNames.length - 1; i++) {
        const parent = classNames[i];
        if (!parents.has(parent)) parents.set(parent, new Set());
        parents.get(parent)!.add(child);
      }
    }
  }
  return parents;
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

  test("no unused CSS classes in App.css", () => {
    const css = readCssWithImports(APP_CSS_PATH);

    const allClasses = extractClassNames(css);
    // Keep file boundaries: joining content could create a match across two files.
    const fileContents = collectTsFiles(SRC_DIR).map((file) => readFileSync(file, "utf-8"));
    const compoundParents = findCompoundParents(css);
    // Every compound child is also in allClasses. Evaluate its unchanged matcher once,
    // not again for each parent; only directly used children qualify, not transitive ones.
    const directlyUsed = new Set(allClasses.filter((cls) => classUsedInFiles(cls, fileContents)));
    const unused = allClasses.filter((cls) => {
      if (cls.startsWith("--") || directlyUsed.has(cls)) return false;
      return ![...(compoundParents.get(cls) ?? [])].some((child) => directlyUsed.has(child));
    });

    if (unused.length > 0) {
      const report = [
        `Found ${unused.length} unused CSS class(es) in App.css:`,
        ...unused.map((c) => `  - .${c}`),
        "",
        "Remove them from App.css or add usage in a .tsx/.ts file.",
      ].join("\n");
      expect.fail(report);
    } else {
      expect(unused).toHaveLength(0);
      expect(allClasses.length).toBeGreaterThan(150); // sanity: there are many used classes
    }
  }, 15000);
});
