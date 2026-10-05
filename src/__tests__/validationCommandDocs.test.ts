import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const rootsToScan = [
  "README.md",
  "docs",
  "scripts",
  "test-all.sh",
  "package.json",
  ".github/workflows",
];
const textExtensions = new Set([".md", ".sh", ".json", ".yaml", ".yml"]);
const unsupportedTestFlags = [
  "--runInBand",
  "--watchAll",
  "--detectOpenHandles",
  "--forceExit",
  "--testPathPattern",
  "--testNamePattern",
  "--coverageReporters",
];
const allowedWarningPattern =
  /\b(Do not|Jest-only|unsupported|not supported|is not a Vitest|is not installed)\b/i;

function collectTextFiles(path: string): string[] {
  if (!existsSync(path)) {
    return [];
  }

  const stat = statSync(path);
  if (stat.isFile()) {
    const extension = path.slice(path.lastIndexOf("."));
    return textExtensions.has(extension) || !path.includes(".") ? [path] : [];
  }

  return readdirSync(path).flatMap((entry) => collectTextFiles(join(path, entry)));
}

describe("validation command documentation", () => {
  it("local-full-ci.sh includes change-aware non-coverage local profiles", () => {
    const script = readFileSync("scripts/local-full-ci.sh", "utf8");
    const workflow = readFileSync(".github/workflows/nightly-macos-validation.yaml", "utf8");
    const profileCommands = [
      "python3 scripts/local_full_ci_applicability.py --base origin/main --head HEAD --tier",
      "npm run -s format:js",
      "npm run -s lint",
      "npm run -s build",
      "npm test",
      "npx knip --production",
      "python3 scripts/collect_release_note_fragments.py --check",
      "python3 -m pytest tools/pivan-harness/tests -q",
      "xargs -0 /bin/bash -n",
      "python3 tools/pivan-harness/cli.py --version",
      "npm run -s format:rust",
      "cargo clippy --workspace --all-targets",
      "cargo build --workspace",
      "run_udeps_toolchain udeps --workspace --manifest-path src-tauri/Cargo.toml --all-targets",
      "./build-prod.sh --bundles app",
    ];
    for (const command of profileCommands) {
      expect(script).toContain(command);
    }
    expect(script).toContain("frontend:final");
    expect(script).toContain("rust:final");
    expect(script).toContain("harness:final");
    expect(script).toContain("full:final");
    expect(script).toContain("full:fast");
    expect(script).not.toContain("npm run -s test:coverage");
    expect(script).not.toContain("cargo llvm-cov");
    expect(workflow).toContain("npm run -s test:coverage");
    expect(workflow).toContain("cargo llvm-cov");
  });

  it("documents focused isolation and bounded recovery without weakening final evidence", () => {
    const workflow = readFileSync("docs/agent-task-workflow.md", "utf8");
    expect(workflow).toContain("scripts/local-full-ci.sh --focused -- npx vitest run");
    expect(workflow).toContain("scripts/local-full-ci.sh --focused -- python3 -m pytest");
    expect(workflow).toMatch(/one same-content retry.*only.*evidence-backed transient/);
    expect(workflow).toContain("Without overriding explicit gates");
    expect(workflow).toContain("Stop unchanged rerun loops");
    expect(workflow).toContain("no useful new evidence or safe path remains");
    expect(workflow).toContain("Ask before ambiguous intended behavior");
    expect(workflow).toContain(
      "Failed/incomplete local validation or required smoke blocks publication, merge and Done",
    );
    expect(workflow).toContain(
      "sufficient final validation and applicable smoke are complete on final content after syncing current main and reviewing impact",
    );
    expect(workflow).toMatch(/stack dump alone never classifies failure/);
    expect(workflow).not.toContain("rerun final validation only if branch content changes");
  });

  it("documents adaptive coverage examples without inventing commands or waiving gates", () => {
    const workflow = readFileSync("docs/agent-task-workflow.md", "utf8");
    for (const clause of [
      "Neutral incoming main",
      "Relevant integration",
      "Local/remote split",
      "Local-only/stronger",
      "Suite/process growth",
      "whole branch against main **and** incoming changes",
      "rename/delete, staged/unstaged/untracked inputs, toolchain and environment",
      "Synchronization alone is not a reason for a full rerun",
      "Retain evidence only for demonstrably unchanged relevant inputs",
      "never relabel old results as tests of the new head",
      "uncertain impact needs broader coverage",
      "pending/skipped/unavailable is not green, failed is blocking",
      "Linux cannot prove macOS/native/artifact/build/toolchain behavior",
      "explicitly full-required tasks still run their required profile",
      "Changed environment invalidates affected retained evidence",
      "Do not cut/quarantine tests, weaken assertions",
      "No numeric budget, mandatory benchmark ritual or runner redesign",
    ]) {
      expect(workflow).toContain(clause);
    }
    expect(workflow).not.toContain("--targeted-final");
    const skill = readFileSync(
      "src-tauri/workspace-scaffold/.agents/skills/delivery-engineering/SKILL.md",
      "utf8",
    );
    expect(skill).toContain("marginal runtime × frequency × concurrent tasks");
    expect(skill).toContain("keep mutable build/test state isolated per worktree");
    expect(skill).toContain("Speed never authorizes failed-test skipping/quarantine");
    expect(skill).toContain("explicit full-profile, local-only/platform/build/artifact");
    const sweep = readFileSync(
      "src-tauri/workspace-scaffold/.agents/skills/rh-task/task-state.md",
      "utf8",
    );
    expect(sweep).toContain("evidence independent of hosted results");
    expect(sweep).toContain("pending/skipped/unavailable is not green");
    expect(sweep).toContain("protection refusals and open PRs remain gates");
    const agents = readFileSync("src-tauri/workspace-scaffold/AGENTS.md", "utf8");
    expect(agents).toContain("For validation selection, heavier tests/process");
    expect(agents).toContain(".agents/skills/delivery-engineering/SKILL.md");
  });

  it("canonical format:js script is cacheless (no --cache flag)", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts["format:js"]).toBeDefined();
    expect(pkg.scripts["format:js"]).not.toContain("--cache");
    expect(pkg.scripts["format:js"]).toContain("prettier --check");
  });

  it("does not reintroduce unsupported Jest-only flags as runnable commands", () => {
    const violations = rootsToScan.flatMap(collectTextFiles).flatMap((file) => {
      const displayPath = relative(process.cwd(), file);
      return readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => {
          const unsupportedFlag = unsupportedTestFlags.find((flag) => line.includes(flag));
          if (!unsupportedFlag || allowedWarningPattern.test(line)) {
            return [];
          }
          return `${displayPath}:${index + 1}: ${unsupportedFlag}: ${line.trim()}`;
        });
    });

    expect(violations).toEqual([]);
  });
});
