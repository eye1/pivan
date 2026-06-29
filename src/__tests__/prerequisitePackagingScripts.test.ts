import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const setupScript = resolve(repoRoot, "scripts/repohub_prereq_setup.sh");
const packageScript = resolve(repoRoot, "scripts/package-prerequisite-pkg.sh");
const dmgScript = resolve(repoRoot, "package-release-dmg.sh");

function fakeToolDir() {
  const dir = mkdtempSync(resolve(tmpdir(), "repohub-prereq-tools-"));
  for (const tool of ["pkgbuild", "pkgutil"]) {
    const path = resolve(dir, tool);
    writeFileSync(path, "#!/bin/sh\necho fake tool $0\n");
    // chmod through spawnSync keeps this test portable with the shell scripts it covers.
    spawnSync("chmod", ["755", path]);
  }
  return dir;
}

describe("RepoHub prerequisite packaging scripts", () => {
  it("prints the safe setup action matrix in dry-run mode without mutating", () => {
    const result = spawnSync("bash", [setupScript, "--dry-run"], { encoding: "utf8" });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("RepoHub prerequisite setup action matrix");
    expect(result.stdout).toContain("Git       detect `git --version`");
    expect(result.stdout).toContain(
      "npm install -g --ignore-scripts @earendil-works/pi-coding-agent",
    );
    expect(result.stdout).toContain("Secrets   never written");
    expect(result.stdout).toContain("Dry run complete; no changes were made.");
  });

  it("dry-runs the prerequisite PKG builder and setup helper", () => {
    const tools = fakeToolDir();
    const outputDir = mkdtempSync(resolve(tmpdir(), "repohub-prereq-pkg-"));
    const result = spawnSync("bash", [packageScript, "--dry-run", "--output-dir", outputDir], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${tools}:${process.env.PATH ?? ""}` },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("setup_script=scripts/repohub_prereq_setup.sh");
    expect(result.stdout).toContain("RepoHub prerequisite setup action matrix");
    expect(result.stdout).toContain("would create:");
    expect(result.stdout).toContain("RepoHub.Prerequisites_");
  });

  it("documents the prerequisite PKG include option in the DMG helper", () => {
    mkdirSync(resolve(tmpdir(), "repohub-prereq-docs"), { recursive: true });
    const result = spawnSync("bash", [dmgScript, "--help"], { encoding: "utf8" });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("--include-prerequisite-pkg");
    expect(result.stdout).toContain("RepoHub Prerequisites.pkg");
    expect(result.stdout).toContain("--prerequisite-pkg PATH");
  });
});
