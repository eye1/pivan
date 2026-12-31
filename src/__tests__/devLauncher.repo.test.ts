import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const roots: string[] = [];
function fixture(useAlias = false) {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), "pivan dev launcher ")));
  roots.push(root);
  const alias = resolve(root, "checkout alias with spaces");
  symlinkSync(root, alias, "dir");
  const checkout = useAlias ? alias : root;
  for (const dir of ["scripts", "bin", "src-tauri/bundled-pi-cli", "home"]) {
    mkdirSync(resolve(root, dir), { recursive: true });
  }
  for (const path of [
    "launch-dev.sh",
    "scripts/prepare-bundled-pi-cli.sh",
    "scripts/patch-bundled-claude-code.mjs",
    "scripts/python_runtime.sh",
    "scripts/cargo_worktree.py",
    "scripts/cargo_worktree.sh",
  ]) {
    copyFileSync(resolve(path), resolve(root, path));
  }
  const bundle = resolve(root, "src-tauri/bundled-pi-cli");
  copyFileSync("src-tauri/bundled-pi-cli/package.json", resolve(bundle, "package.json"));
  copyFileSync("src-tauri/bundled-pi-cli/package-lock.json", resolve(bundle, "package-lock.json"));
  copyFileSync(
    "src-tauri/bundled-pi-cli/claude-code-resource.json",
    resolve(bundle, "claude-code-resource.json"),
  );
  const cli = resolve(bundle, "node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js");
  const manifest = JSON.parse(readFileSync(resolve(bundle, "package.json"), "utf8"));
  const version = manifest.dependencies["@earendil-works/pi-coding-agent"];
  const inventoryPath = resolve(bundle, "claude-code-resource.json");
  const inventory = JSON.parse(readFileSync(inventoryPath, "utf8"));
  const lock = JSON.parse(readFileSync(resolve(bundle, "package-lock.json"), "utf8"));
  const extensionVersion = lock.packages[`node_modules/${inventory.package}`].version;
  for (const path of Object.keys(inventory.sha256)) {
    const bytes = Buffer.from(
      path === "package.json"
        ? JSON.stringify({ version: extensionVersion })
        : `Synthetic extension fixture: ${path}\n`,
    );
    const target = resolve(root, "extension-fixture", path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
    inventory.sha256[path] = createHash("sha256").update(bytes).digest("hex");
  }
  writeFileSync(inventoryPath, JSON.stringify(inventory));
  for (const [name, files] of Object.entries({
    "web-tree-sitter": ["package.json", "web-tree-sitter.js", "web-tree-sitter.wasm"],
    "tree-sitter-bash": ["package.json", "tree-sitter-bash.wasm"],
  })) {
    for (const file of files) {
      const target = resolve(root, "parser-fixture", name, file);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(resolve("node_modules", name, file), target);
    }
  }
  function executable(name: string, body: string) {
    const path = resolve(root, "bin", name);
    writeFileSync(path, `#!/bin/bash\nset -e\n${body}\n`);
    chmodSync(path, 0o755);
  }
  executable(
    "npm",
    `
if [ "$1 $2" = "run bundled-node:prepare" ]; then
  echo node >> "$TEST_ROOT/node-prepared"
  exit 0
fi
if [ "$1 $2" = "run bundled-pi:prepare" ]; then
  exec /bin/bash scripts/prepare-bundled-pi-cli.sh
fi
if [ "$1" = install ] || [ "$1" = ci ]; then
  printf '%s\\n' "$@" > "$TEST_ROOT/npm-args"
  printf '%s\\n' "$PWD" > "$TEST_ROOT/npm-cwd"
  [ "$PWD" = "$TEST_ROOT/src-tauri/bundled-pi-cli" ] || exit 98
  [ "$3" = "$PWD" ] || exit 97
  echo "$1" >> "$TEST_ROOT/installs"
  if [ -n "$TEST_PREP_ERROR" ]; then
    echo "$TEST_PREP_ERROR" >&2
    exit 42
  fi
  if [ "$TEST_SKIP_CLI" != 1 ]; then
    mkdir -p "$3/node_modules/@earendil-works/pi-coding-agent/dist/bundle"
    printf '%s\\n' "$TEST_INSTALL_VERSION" > "$3/node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js"
  fi
  if [ "$TEST_SKIP_PARSER" != 1 ]; then
    mkdir -p "$3/node_modules"
    cp -R "$TEST_ROOT/parser-fixture/." "$3/node_modules/"
    if [ "$TEST_CORRUPT_PARSER" = 1 ]; then
      printf broken > "$3/node_modules/tree-sitter-bash/tree-sitter-bash.wasm"
    fi
  fi
  if [ "$TEST_SKIP_EXTENSION" != 1 ]; then
    mkdir -p "$3/node_modules/@earendil-works/pi-claude-code"
    cp -R "$TEST_ROOT/extension-fixture/." "$3/node_modules/@earendil-works/pi-claude-code/"
    if [ "$TEST_CORRUPT_EXTENSION" = 1 ]; then
      printf broken > "$3/node_modules/@earendil-works/pi-claude-code/src/index.ts"
    fi
  fi
  if [ "$1" = install ]; then
    echo '{}' > "$3/package-lock.json"
  else
    "$TEST_REAL_NODE" --input-type=module - <<'JS'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const { packages } = JSON.parse(readFileSync('package-lock.json'));
for (const [path, { version }] of Object.entries(packages)) {
  if (!path) continue;
  mkdirSync(path, { recursive: true });
  const manifest = join(path, 'package.json');
  const metadata = existsSync(manifest) ? JSON.parse(readFileSync(manifest)) : {};
  writeFileSync(manifest, JSON.stringify({ ...metadata, version }));
}
JS
  fi
  exit 0
fi
exit 99`,
  );
  executable(
    "node",
    `
if [ "$1" = --input-type=module ]; then
  echo abi >> "$TEST_ROOT/parser-probes"
  exec "$TEST_REAL_NODE" "$@"
fi
if [[ "$1" = */patch-bundled-claude-code.mjs ]]; then
  exec "$TEST_REAL_NODE" "$@"
fi
head -n 1 "$1"`,
  );
  executable(
    "npx",
    `printf '%s\\n' "$@" > "$TEST_ROOT/launched.partial"; mv "$TEST_ROOT/launched.partial" "$TEST_ROOT/launched"`,
  );
  const env = {
    ...process.env,
    PATH: `${resolve(root, "bin")}:${process.env.PATH}`,
    HOME: resolve(root, "home"),
    TMPDIR: root,
    BASH_ENV: "",
    PWD: checkout,
    TEST_ROOT: root,
    TEST_PREP_ERROR: "",
    TEST_INSTALL_VERSION: version,
    TEST_SKIP_CLI: "",
    TEST_SKIP_PARSER: "",
    TEST_CORRUPT_PARSER: "",
    TEST_SKIP_EXTENSION: "",
    TEST_CORRUPT_EXTENSION: "",
    TEST_REAL_NODE: process.execPath,
    PIVAN_WORKSPACE_ROOT: root,
    PIVAN_PRIMARY_REPO_PATH: root,
    PIVAN_DEV_INSTANCE_ID: "t0865",
    PIVAN_DEV_PORT: "15865",
    PIVAN_DEV_HMR_PORT: "15866",
    PIVAN_DEV_BRIDGE_PORT: "18865",
    PIVAN_DEV_PRESENT_WINDOW: "0",
  };
  const run = (script: string, extra = {}, args: string[] = []) =>
    spawnSync("/bin/bash", [resolve(checkout, script), ...args], {
      cwd: checkout,
      env: { ...env, ...extra },
      encoding: "utf8",
    });
  const launch = (extra = {}, args: string[] = []) => run("launch-dev.sh", extra, args);
  const prepare = (extra = {}) => run("scripts/prepare-bundled-pi-cli.sh", extra);
  const inputs = () =>
    ["package.json", "package-lock.json", "claude-code-resource.json"].map((name) =>
      readFileSync(resolve(bundle, name), "utf8"),
    );
  return { root, bundle, cli, version, launch, prepare, inputs };
}

afterEach(() => roots.splice(0).forEach((root) => rmSync(root, { recursive: true, force: true })));

describe.each([false, true])("isolated dev launcher (alias=%s)", (useAlias) => {
  it("prepares an absent bundle before launch and reuses the verified warm bundle", async () => {
    const { root, launch, inputs } = fixture(useAlias);
    const before = inputs();
    const result = launch({ PIVAN_DEV_PRESENT_WINDOW: undefined });
    expect(result.status, result.stderr).toBe(0);
    expect(result.stdout).toContain("Bundled Pi CLI ready:");
    await vi.waitFor(() => expect(existsSync(resolve(root, "launched"))).toBe(true), {
      timeout: 5000,
    });
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\n");
    expect(readFileSync(resolve(root, "node-prepared"), "utf8")).toBe("node\n");
    const config = JSON.parse(readFileSync(resolve(root, "pivan-tauri-dev-t0865.json"), "utf8"));
    expect(config.identifier).toBe("com.pivan.app.dev.t0865");
    expect(config.app.windows[0]).toHaveProperty("devtools", false);
    expect(config.app.windows[0]).not.toHaveProperty("alwaysOnTop");
    expect(config.app.windows[0]).not.toHaveProperty("focus");
    expect(config.app.windows[0]).not.toHaveProperty("visible");
    expect(config.app.windows[0]).not.toHaveProperty("backgroundThrottling");
    expect(config.build).toEqual({
      beforeDevCommand: "PIVAN_DEV_PORT=15865 PIVAN_DEV_HMR_PORT=15866 npm run dev",
      devUrl: "http://pivan.localhost:15865",
    });
    rmSync(resolve(root, "launched"));
    const warm = launch();
    expect(warm.status, warm.stderr).toBe(0);
    expect(warm.stdout).toContain("already prepared");
    expect(JSON.parse(readFileSync(resolve(root, "pivan-tauri-dev-t0865.json"), "utf8"))).toEqual(
      config,
    );
    await vi.waitFor(() => expect(existsSync(resolve(root, "launched"))).toBe(true), {
      timeout: 5000,
    });
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\n");
    expect(inputs()).toEqual(before);
  }, 15_000);

  it("presents only explicitly opted-in dev windows without adding capabilities", async () => {
    const { root, launch } = fixture(useAlias);
    const result = launch({ PIVAN_DEV_PRESENT_WINDOW: "1" });
    expect(result.status, result.stderr).toBe(0);
    await vi.waitFor(
      () =>
        expect(readFileSync(resolve(root, "launched"), "utf8").trim().split("\n")).toEqual([
          "tauri",
          "dev",
          "--config",
          resolve(root, "pivan-tauri-dev-t0865.json"),
        ]),
      { timeout: 5000 },
    );
    const config = JSON.parse(readFileSync(resolve(root, "pivan-tauri-dev-t0865.json"), "utf8"));
    expect(config.app.windows[0]).toMatchObject({
      visible: true,
      focus: true,
      devtools: false,
      backgroundThrottling: "disabled",
    });
    expect(config.app.windows[0]).not.toHaveProperty("alwaysOnTop");
    const base = JSON.parse(readFileSync(resolve("src-tauri/tauri.conf.json"), "utf8"));
    expect(base.app.windows[0]).not.toHaveProperty("alwaysOnTop");
    expect(config.app).not.toHaveProperty("security");
    expect(config).not.toHaveProperty("capabilities");
  });

  it("adds --no-watch to foreground and detached launches only when opted in", async () => {
    const { root, launch } = fixture(useAlias);
    const config = resolve(root, "pivan-tauri-dev-t0865.json");
    const launched = () => readFileSync(resolve(root, "launched"), "utf8").trim().split("\n");
    const waitForLaunch = () =>
      vi.waitFor(() => expect(existsSync(resolve(root, "launched"))).toBe(true), { timeout: 5000 });
    const cases: [Record<string, string | undefined>, string[], string[]][] = [
      [{}, [], []],
      [{ PIVAN_DEV_NO_WATCH: "0" }, [], []],
      [{ PIVAN_DEV_NO_WATCH: "1" }, ["--no-watch"], []],
      [{ PIVAN_DEV_NO_WATCH: "1" }, ["--no-watch"], ["--foreground"]],
    ];
    for (const [env, flags, args] of cases) {
      rmSync(resolve(root, "launched"), { force: true });
      const result = launch(env, args);
      expect(result.status, result.stderr).toBe(0);
      await waitForLaunch();
      expect(launched()).toEqual(["tauri", "dev", ...flags, "--config", config]);
    }
  }, 30_000);

  it("rejects an invalid no-watch value before preparing or launching", () => {
    const { root, launch } = fixture(useAlias);
    const result = launch({ PIVAN_DEV_NO_WATCH: "yes" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("PIVAN_DEV_NO_WATCH must be 0 or 1");
    expect(existsSync(resolve(root, "installs"))).toBe(false);
    expect(existsSync(resolve(root, "launched"))).toBe(false);
  });

  it("rejects malformed dev presentation controls before preparing or launching", () => {
    const { root, launch } = fixture(useAlias);
    const result = launch({ PIVAN_DEV_PRESENT_WINDOW: "true, arbitrary" });
    expect(result.status).toBe(2);
    expect(existsSync(resolve(root, "installs"))).toBe(false);
    expect(existsSync(resolve(root, "launched"))).toBe(false);
  });

  it("returns the original preparation failure without launching Tauri or claiming success", () => {
    const { root, launch } = fixture(useAlias);
    const result = launch({ TEST_PREP_ERROR: "registry unavailable: original failure" });
    expect(result.status).toBe(42);
    expect(result.stderr).toContain("registry unavailable: original failure");
    expect(result.stdout).not.toContain("Pivan launching");
    expect(existsSync(resolve(root, "launched"))).toBe(false);
  });
});

describe.each([false, true])("shared bundled Pi preparation (alias=%s)", (useAlias) => {
  it("uses physical npm cwd/prefix and immutable locked inputs for cold and warm preparation", () => {
    const { root, bundle, prepare, inputs } = fixture(useAlias);
    const before = inputs();
    const cold = prepare();
    expect(cold.status, cold.stderr).toBe(0);
    expect(readFileSync(resolve(root, "npm-cwd"), "utf8")).toBe(`${bundle}\n`);
    expect(readFileSync(resolve(root, "npm-args"), "utf8").trim().split("\n")).toEqual([
      "ci",
      "--prefix",
      bundle,
      "--omit=dev",
      "--no-audit",
      "--no-fund",
    ]);
    expect(inputs()).toEqual(before);
    const warm = prepare();
    expect(warm.status, warm.stderr).toBe(0);
    expect(warm.stdout).toContain("already prepared");
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\n");
    expect(inputs()).toEqual(before);
  });

  it("repairs a wrong existing runtime using the pinned lock", () => {
    const { root, cli, version, prepare, inputs } = fixture(useAlias);
    const before = inputs();
    mkdirSync(dirname(cli), { recursive: true });
    writeFileSync(cli, "wrong-version\n");
    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    expect(readFileSync(cli, "utf8")).toBe(`${version}\n`);
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\n");
    expect(inputs()).toEqual(before);
  });

  it.each(["wrong version", "missing directory"])(
    "reinstalls a locked package with %s",
    (drift) => {
      const { root, bundle, prepare, inputs } = fixture(useAlias);
      const before = inputs();
      const packagePath = "node_modules/@isaacs/nonrecursive-glob-match";
      const dir = resolve(bundle, packagePath);
      const manifest = resolve(dir, "package.json");
      const cold = prepare();
      expect(cold.status, cold.stderr).toBe(0);
      if (drift === "wrong version") writeFileSync(manifest, JSON.stringify({ version: "1.1.9" }));
      else rmSync(dir, { recursive: true });

      const repaired = prepare();
      expect(repaired.status, repaired.stderr).toBe(0);
      expect(repaired.stdout).toContain("Bundled Pi CLI ready:");
      expect(JSON.parse(readFileSync(manifest, "utf8")).version).toBe(
        JSON.parse(before[1]).packages[packagePath].version,
      );
      const warm = prepare();
      expect(warm.status, warm.stderr).toBe(0);
      expect(warm.stdout).toContain("already prepared");
      expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\nci\n");
      expect(inputs()).toEqual(before);
    },
  );

  it("keeps a warm bundle when an optional locked package is absent", () => {
    const { root, bundle, prepare, inputs } = fixture(useAlias);
    const path = "node_modules/@isaacs/nonrecursive-glob-match";
    const lockPath = resolve(bundle, "package-lock.json");
    const lock = JSON.parse(readFileSync(lockPath, "utf8"));
    lock.packages[path].optional = true;
    writeFileSync(lockPath, JSON.stringify(lock));
    const before = inputs();
    const cold = prepare();
    expect(cold.status, cold.stderr).toBe(0);
    rmSync(resolve(bundle, path), { recursive: true });

    const warm = prepare();
    expect(warm.status, warm.stderr).toBe(0);
    expect(warm.stdout).toContain("already prepared");
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\n");
    expect(inputs()).toEqual(before);
  });

  it.each(["missing-wasm", "wrong-version"])("repairs warm parser assets: %s", (damage) => {
    const { root, bundle, prepare, inputs } = fixture(useAlias);
    const before = inputs();
    expect(prepare().status).toBe(0);
    const grammar = resolve(bundle, "node_modules/tree-sitter-bash");
    if (damage === "missing-wasm") rmSync(resolve(grammar, "tree-sitter-bash.wasm"));
    else {
      const path = resolve(grammar, "package.json");
      writeFileSync(
        path,
        JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), version: "0.0.0" }),
      );
    }
    const repaired = prepare();
    expect(repaired.status, repaired.stderr).toBe(0);
    expect(repaired.stdout).toContain(
      "boundary WASM parser and pinned Claude Code inventory verified",
    );
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\nci\n");
    expect(inputs()).toEqual(before);
  });

  it.each(["missing-entry", "changed-module"])("repairs warm extension assets: %s", (damage) => {
    const { root, bundle, prepare, inputs } = fixture(useAlias);
    const before = inputs();
    const cold = prepare();
    expect(cold.status, cold.stderr).toBe(0);
    const path = resolve(bundle, "node_modules/@earendil-works/pi-claude-code/src/index.ts");
    if (damage === "missing-entry") rmSync(path);
    else writeFileSync(path, "changed source");
    const repaired = prepare();
    expect(repaired.status, repaired.stderr).toBe(0);
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("ci\nci\n");
    expect(inputs()).toEqual(before);
  });

  it.each([{ TEST_SKIP_EXTENSION: "1" }, { TEST_CORRUPT_EXTENSION: "1" }])(
    "refuses incomplete extension installation before launch: %j",
    (extra) => {
      const { root, launch, inputs } = fixture(useAlias);
      const before = inputs();
      const result = launch(extra);
      expect(result.status).toBe(1);
      expect(result.stderr.length).toBeGreaterThan(0);
      expect(result.stdout).not.toContain("Bundled Pi CLI ready:");
      expect(result.stdout).not.toContain("Pivan launching");
      expect(existsSync(resolve(root, "launched"))).toBe(false);
      expect(inputs()).toEqual(before);
    },
  );

  it.each([{ TEST_SKIP_PARSER: "1" }, { TEST_CORRUPT_PARSER: "1" }])(
    "refuses incomplete parser installation before launch: %j",
    (extra) => {
      const { root, launch, inputs } = fixture(useAlias);
      const before = inputs();
      const result = launch(extra);
      expect(result.status).toBe(1);
      expect(result.stderr.length).toBeGreaterThan(0);
      expect(readFileSync(resolve(root, "parser-probes"), "utf8")).toContain("abi");
      expect(result.stdout).not.toContain("Bundled Pi CLI ready:");
      expect(result.stdout).not.toContain("Pivan launching");
      expect(existsSync(resolve(root, "launched"))).toBe(false);
      expect(inputs()).toEqual(before);
    },
  );

  it("retains missing-lock bootstrap installation", () => {
    const { root, bundle, prepare } = fixture(useAlias);
    rmSync(resolve(bundle, "package-lock.json"));
    const result = prepare();
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(resolve(bundle, "package-lock.json"))).toBe(true);
    expect(readFileSync(resolve(root, "installs"), "utf8")).toBe("install\n");
  });

  it.each([
    [{ TEST_SKIP_CLI: "1" }, "entrypoint missing after install"],
    [{ TEST_INSTALL_VERSION: "wrong-version" }, "version mismatch"],
  ])(
    "rejects an invalid installed runtime without detaching the launcher: %j",
    (extra, message) => {
      const { root, launch, inputs } = fixture(useAlias);
      const before = inputs();
      const result = launch(extra);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(message);
      expect(result.stdout).not.toContain("Bundled Pi CLI ready:");
      expect(result.stdout).not.toContain("Pivan launching");
      expect(existsSync(resolve(root, "launched"))).toBe(false);
      expect(inputs()).toEqual(before);
    },
  );
});
