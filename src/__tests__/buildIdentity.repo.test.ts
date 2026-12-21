import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
}

const roots: string[] = [];
afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

function checkout() {
  const root = mkdtempSync(resolve(tmpdir(), "pivan-build-identity-"));
  roots.push(root);
  const bin = resolve(root, "bin");
  mkdirSync(bin);
  mkdirSync(resolve(root, "scripts"));
  for (const script of ["build-prod.sh", "install-prod.sh"]) {
    copyFileSync(resolve(repoRoot, script), resolve(root, script));
  }
  const executable = (file: string, script: string) =>
    writeFileSync(resolve(root, file), `#!/bin/sh\nset -eu\n${script}\n`, { mode: 0o755 });
  executable("scripts/cargo_worktree.sh", "pivan_cargo_admit() { return 0; }");
  executable("scripts/prod_app_identity.sh", 'printf "%s\\n" "$@" > identity-args');
  for (const tool of ["npm", "node", "codesign", "xattr"]) executable(`bin/${tool}`, "exit 0");
  executable(
    "bin/npx",
    `printf '%s\\n' "$PIVAN_GIT_SHA" "$@" > invocation
mkdir -p src-tauri/target/release/bundle/macos/Pivan.app
cp invocation src-tauri/target/release/bundle/macos/Pivan.app/identity`,
  );
  const run = (command: string, ...args: string[]) => {
    const result = spawnSync(command, args, {
      cwd: root,
      encoding: "utf8",
      timeout: 10_000,
      env: {
        HOME: root,
        PATH: `${bin}:/usr/bin:/bin`,
        PIVAN_GIT_SHA: "",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Fixture",
        GIT_AUTHOR_EMAIL: "fixture@example.invalid",
        GIT_COMMITTER_NAME: "Fixture",
        GIT_COMMITTER_EMAIL: "fixture@example.invalid",
      },
    });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout.trimEnd();
  };
  run("git", "init", "-q");
  writeFileSync(resolve(root, "tracked"), "committed");
  run("git", "add", "tracked");
  run("git", "-c", "commit.gpgsign=false", "commit", "-qm", "fixture");
  return { root, run, sha: run("git", "rev-parse", "HEAD") };
}

describe("build and install identity", () => {
  it("injects the current git commit into About/build diagnostics", () => {
    const buildRs = readRepoFile("src-tauri/build.rs");

    expect(buildRs).toContain("cargo:rerun-if-env-changed=PIVAN_GIT_SHA");
    expect(buildRs).toContain("rev-parse");
    expect(buildRs).toContain("--verify");
    expect(buildRs).toContain("HEAD");
    expect(buildRs).toContain("status");
    expect(buildRs).toContain("--porcelain");
    expect(buildRs).toContain("cargo:rustc-env=PIVAN_GIT_SHA");
  });

  it("passes the clean checkout identity and optional bundle target to Tauri", () => {
    const { root, run, sha } = checkout();
    const output = run("/bin/bash", "build-prod.sh", "--app-bundle-only");
    expect(output).toContain(`git_sha=${sha} dirty=no`);
    expect(readFileSync(resolve(root, "invocation"), "utf8").trimEnd().split("\n")).toEqual([
      sha,
      "tauri",
      "build",
      "--bundles",
      "app",
    ]);
  });

  it("builds and inspects a dirty checkout but preserves the previous build with --skip-build", () => {
    const { root, run, sha } = checkout();
    const app = resolve(root, "install location/Pivan.app");
    writeFileSync(resolve(root, "tracked"), "locally modified");
    const install = (...args: string[]) =>
      run("/bin/bash", "install-prod.sh", "--no-sign", "--app-path", app, ...args);
    expect(install()).toContain(`git_sha=${sha}-dirty dirty=yes`);
    const installedIdentity = () => readFileSync(resolve(app, "identity"), "utf8");
    expect(installedIdentity()).toBe(`${sha}-dirty\ntauri\nbuild\n`);
    expect(readFileSync(resolve(root, "identity-args"), "utf8")).toBe(`--app\n${app}\n`);

    writeFileSync(resolve(root, "tracked"), "committed");
    expect(install("--skip-build")).toContain(`git_sha=${sha} dirty=no`);
    expect(installedIdentity()).toBe(`${sha}-dirty\ntauri\nbuild\n`);
  });
});
