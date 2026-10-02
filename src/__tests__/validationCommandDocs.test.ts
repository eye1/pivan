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
  it("routes reviewed targeted final execution without shrinking the full profile", () => {
    const guide = readFileSync("docs/targeted-local-ci.md", "utf8");
    const runner = readFileSync("scripts/local-full-ci.sh", "utf8");
    expect(guide).toContain("--targeted-final --sync-from");
    expect(guide).toContain("saved-base-to-current-head integration delta");
    expect(guide).toMatch(/independent\s+`smoke`/i);
    expect(guide).toContain("empty or partial registration");
    expect(guide).toContain("No tests were removed");
    expect(runner).toContain("local maxfail=1");
    expect(runner).toContain("--diagnostic-all");
    expect(runner).toContain('if [ "$diagnostic_all" = true ]; then maxfail=0; fi');
  });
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
    expect(workflow).toContain(
      "3 corrective attempts or 3600 seconds are advisory reassessment checkpoints",
    );
    expect(workflow).toContain("An actually in-flight older worker retains its installed profile");
    expect(workflow).toContain("do not shrink a progressing command");
    expect(workflow).not.toContain("cap the next invocation by the episode's remaining seconds");
    expect(workflow).toContain("no progress");
    expect(workflow).toContain("VITEST_MAX_WORKERS=2 npm run ci:local-full");
    expect(workflow).toContain("The agent owns bounded repair judgment");
    expect(workflow).toContain("Never skip/quarantine tests");
    const scaffold = readFileSync(
      "src-tauri/workspace-scaffold/.agents/skills/rh-task/SKILL.md",
      "utf8",
    );
    for (const text of [workflow, scaffold]) {
      expect(text).toContain(
        "3 corrective attempts or 3600 seconds are advisory reassessment checkpoints",
      );
      expect(text).toMatch(
        /Explicit hard limits(?:, narrower task restrictions)?(?: and|,) legacy saved budgets remain binding/,
      );
      expect(text).toContain("genuinely stuck work");
      expect(text).not.toMatch(/at most 3 corrective attempts/i);
      expect(text).toContain("finite");
      expect(text).toContain("another member's work");
      expect(text).toContain(
        "There is no retry-permission ledger, failure-set elimination rule or checker verdict",
      );
      expect(text).not.toContain("local_validation_recovery.py");
      expect(text).not.toContain("recovery-guard.sh");
      expect(text).not.toContain("recovery.json");
      expect(text).not.toContain("unchanged fingerprint/condition");
      expect(text).not.toContain("reassessment receipts bound");
      expect(text).toContain("necessary localized source/test/fixture");
      expect(text).toContain("narrower");
      expect(text).not.toMatch(/Stop on repeated, ambiguous/);
    }
    expect(workflow).toMatch(
      /required synchronized validation route passes on the final synchronized head/,
    );
    expect(workflow).toContain(
      "local-full-required cases still require the complete affected-domain/full profile",
    );
    expect(workflow).toMatch(/stack dump alone never classifies the failure/);
    expect(workflow).not.toContain("rerun final validation only if branch content changes");
  });

  it("documents synchronized targeted-local plus hosted-CI routing without weakening blockers", () => {
    const workflow = readFileSync("docs/agent-task-workflow.md", "utf8");
    const routing = workflow
      .split("### Synchronized validation routing matrix")[1]
      .split("### CI infrastructure reference")[0];
    for (const phrase of [
      "Targeted local + task-linked hosted CI eligible",
      "ordinary narrow frontend, Rust or portable-harness source/docs changes",
      "targeted local commands exercise the touched behavior",
      "Local full still mandatory",
      "workflow, dependency, package, build, release/signing",
      "local CI runner/classifier/toolchain",
      "missing hosted-CI registration",
      "known failed hosted checks",
      "Do not wait, sleep, watch or poll solely for hosted checks",
      "pending/unavailable is never green",
      "known hosted failures",
      "terminal verifier/finalizer truth",
      "not applicable, not passed",
    ])
      expect(routing).toContain(phrase);
    expect(workflow).toContain(
      "select the commands that cover the touched behavior; these are evidence for the eligible targeted route",
    );
    expect(workflow).toContain(
      "targeted local commands plus task-linked hosted CI for eligible narrow changes",
    );
  });

  it("documents disposable readiness before synchronized final validation and smoke", () => {
    const workflow = readFileSync("docs/agent-task-workflow.md", "utf8");
    const handoff = workflow
      .split("## Single-publish PR handoff")[1]
      .split("## Dev app and smoke evidence")[0];
    const steps = [
      "disposable smoke rehearsal",
      "Stabilize implementation and smoke drivers",
      "Fetch and merge current `origin/main`",
      "required post-sync validation",
      "Run final applicable smoke",
      "push the feature branch once",
    ];
    let previous = -1;
    for (const step of steps) {
      const position = handoff.indexOf(step);
      expect(position, step).toBeGreaterThan(previous);
      previous = position;
    }
    for (const invariant of [
      "Early rehearsal never replaces this gate",
      "A final smoke failure still blocks delivery",
      "repeat the required final validation and final smoke",
      "unchanged HEAD alone is insufficient",
      "dirty/untracked content, environment",
      "saved native requirements",
      "failed/interrupted checks",
      "Missing native receipts or explicit rerun requirements",
      "no result cache",
    ])
      expect(handoff).toContain(invariant);
    expect(workflow).toContain("never use the live operator workspace");
    expect(workflow).toContain("Rehearsal is diagnostic, not final evidence");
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
