import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const roots: string[] = [];
function fixture() {
  const root = mkdtempSync(resolve(tmpdir(), "pivan dev launcher "));
  roots.push(root);
  for (const dir of ["scripts", "bin", "src-tauri/bundled-pi-cli", "home"]) {
    mkdirSync(resolve(root, dir), { recursive: true });
  }
  for (const path of [
    "launch-dev.sh",
    "scripts/prepare-bundled-pi-cli.sh",
    "src-tauri/bundled-pi-cli/package.json",
    "src-tauri/bundled-pi-cli/package-lock.json",
  ]) {
    copyFileSync(resolve(path), resolve(root, path));
  }
  const manifest = JSON.parse(
    readFileSync(resolve(root, "src-tauri/bundled-pi-cli/package.json"), "utf8"),
  );
  const version = manifest.dependencies["@earendil-works/pi-coding-agent"];
  function executable(name: string, body: string) {
    const path = resolve(root, "bin", name);
    writeFileSync(path, `#!/bin/bash\nset -e\n${body}\n`);
    chmodSync(path, 0o755);
  }
  executable(
    "npm",
    `
if [ "$1 $2" = "run bundled-pi:prepare" ]; then
  exec /bin/bash scripts/prepare-bundled-pi-cli.sh
fi
if [ "$1" = install ]; then
  echo install >> "$TEST_ROOT/installs"
  if [ -n "$TEST_PREP_ERROR" ]; then
    echo "$TEST_PREP_ERROR" >&2
    exit 42
  fi
  mkdir -p "$3/node_modules/@earendil-works/pi-coding-agent/dist/bundle"
  touch "$3/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
  exit 0
fi
exit 99`,
  );
  executable("node", `echo '${version}'`);
  executable("npx", `printf '%s\\n' "$@" > "$TEST_ROOT/launched"`);
  const env = {
    ...process.env,
    PATH: `${resolve(root, "bin")}:${process.env.PATH}`,
    HOME: resolve(root, "home"),
    TMPDIR: root,
    TEST_ROOT: root,
    TEST_PREP_ERROR: "",
    PIVAN_WORKSPACE_ROOT: root,
    PIVAN_PRIMARY_REPO_PATH: root,
    PIVAN_DEV_INSTANCE_ID: "t865",
    PIVAN_DEV_PORT: "15865",
    PIVAN_DEV_HMR_PORT: "15866",
    PIVAN_DEV_BRIDGE_PORT: "18865",
  };
  const launch = (extra = {}) =>
    spawnSync("/bin/bash", [resolve(root, "launch-dev.sh")], {
      cwd: root,
      env: { ...env, ...extra },
      encoding: "utf8",
    });
  return { root, launch };
}

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

describe("isolated dev launcher", () => {
  it("prepares an absent bundle before launch and reuses the verified warm bundle", async () => {
    const { root, launch } = fixture();
    const result = launch();
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Bundled Pi CLI ready:");
    await vi.waitFor(() => expect(existsSync(resolve(root, "launched"))).toBe(true));
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("install\n");
    const config = JSON.parse(readFileSync(resolve(root, "pivan-tauri-dev-t865.json"), "utf8"));
    expect(config.identifier).toBe("com.pivan.app.dev.t865");
    expect(config.build).toEqual({
      beforeDevCommand: "PIVAN_DEV_PORT=15865 PIVAN_DEV_HMR_PORT=15866 npm run dev",
      devUrl: "http://pivan.localhost:15865",
    });
    rmSync(resolve(root, "launched"));
    const warm = launch();
    expect(warm.status, warm.stderr).toBe(0);
    expect(warm.stdout).toContain("already prepared");
    await vi.waitFor(() => expect(existsSync(resolve(root, "launched"))).toBe(true));
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("install\n");
  });

  it("returns the original preparation failure without launching Tauri or claiming success", () => {
    const { root, launch } = fixture();
    const result = launch({ TEST_PREP_ERROR: "registry unavailable: original failure" });
    expect(result.status).toBe(42);
    expect(result.stderr).toContain("registry unavailable: original failure");
    expect(result.stdout).not.toContain("Pivan launching");
    expect(existsSync(resolve(root, "launched"))).toBe(false);
  });
});
