import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const versionScript = resolve(repoRoot, "scripts/check-version-consistency.mjs");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function versionFixture(tauriVersion = "1.2.3") {
  const fixtureRoot = mkdtempSync(resolve(tmpdir(), "pivan version check With Spaces-"));
  tempDirs.push(fixtureRoot);
  mkdirSync(resolve(fixtureRoot, "scripts"));
  mkdirSync(resolve(fixtureRoot, "src-tauri"));
  cpSync(versionScript, resolve(fixtureRoot, "scripts/check-version-consistency.mjs"));
  writeFileSync(resolve(fixtureRoot, "package.json"), '{"version":"1.2.3"}\n');
  writeFileSync(
    resolve(fixtureRoot, "src-tauri/tauri.conf.json"),
    `${JSON.stringify({ version: tauriVersion })}\n`,
  );
  writeFileSync(
    resolve(fixtureRoot, "src-tauri/Cargo.toml"),
    '[package]\nname = "version-fixture"\nversion = "1.2.3"\n',
  );
  return fixtureRoot;
}

function runVersionCheck(fixtureRoot: string) {
  return spawnSync("node", [resolve(fixtureRoot, "scripts/check-version-consistency.mjs")], {
    cwd: fixtureRoot,
    encoding: "utf8",
  });
}

describe("version consistency script", () => {
  it("resolves repository metadata from a path containing spaces", () => {
    const result = runVersionCheck(versionFixture());

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Pivan app version 1.2.3 is synchronized");
    expect(result.stderr).toBe("");
  });

  it("still reports version drift from a path containing spaces", () => {
    const result = runVersionCheck(versionFixture("1.2.4"));

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("Version metadata drift detected");
    expect(result.stderr).toContain(
      "src-tauri/tauri.conf.json version 1.2.4 does not match package.json 1.2.3",
    );
  });
});
