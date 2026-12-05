import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

function readRepoFile(path: string) {
  return readFileSync(resolve(repoRoot, path), "utf8");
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

  it("prints and forwards source identity through production build/install scripts", () => {
    const buildProd = readRepoFile("build-prod.sh");
    const installProd = readRepoFile("install-prod.sh");

    expect(buildProd).toContain("Source identity: git_sha=");
    expect(buildProd).toContain("export PIVAN_GIT_SHA");
    expect(buildProd).toContain("git status --porcelain --untracked-files=no");

    expect(installProd).toContain("Checkout source identity: git_sha=");
    expect(installProd).toContain("--skip-build selected; checkout source identity may not match");
    expect(installProd).toContain("scripts/prod_app_identity.sh --app");
    expect(installProd).toContain("./launch-prod.sh");
    expect(installProd).toContain("capture-only bridge with: scripts/capture_app_window.sh");
  });
});
