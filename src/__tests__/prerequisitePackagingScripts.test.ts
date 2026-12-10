import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const setupScript = resolve(repoRoot, "installer/pivan_prereq_setup.sh");
const packageScript = resolve(repoRoot, "scripts/package-prerequisite-pkg.sh");
const unifiedInstallerScript = resolve(repoRoot, "scripts/package-unified-installer-pkg.sh");
const dmgScript = resolve(repoRoot, "scripts/package-release-dmg.sh");
const policyPython = spawnSync("python3", ["-c", "import sys; print(sys.executable)"], {
  encoding: "utf8",
}).stdout.trim();
const shellQuote = (value: string) => "'" + value.replace(/'/g, "'\\''") + "'";

function writeExecutable(path: string, body: string) {
  writeFileSync(path, body);
  spawnSync("chmod", ["755", path]);
}

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempFixture(prefix: string) {
  const dir = mkdtempSync(resolve(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function fakeToolDir() {
  const dir = tempFixture("pivan-prereq-tools-");
  for (const tool of ["pkgbuild", "pkgutil"]) {
    writeExecutable(resolve(dir, tool), "#!/bin/sh\necho fake tool $0\n");
  }
  return dir;
}

function unifiedInstallerFixture() {
  const root = tempFixture("pivan-unified-version-");
  mkdirSync(resolve(root, "installer"), { recursive: true });
  mkdirSync(resolve(root, "scripts"), { recursive: true });
  mkdirSync(resolve(root, "src-tauri"), { recursive: true });
  mkdirSync(resolve(root, "tools/pivan-harness/runtime"), { recursive: true });

  copyFileSync(unifiedInstallerScript, resolve(root, "scripts/package-unified-installer-pkg.sh"));
  spawnSync("chmod", ["755", resolve(root, "scripts/package-unified-installer-pkg.sh")]);

  writeFileSync(
    resolve(root, "package.json"),
    '{"name":"pivan-test","version":"1.2.3","scripts":{"version:check":"true"}}\n',
  );
  writeFileSync(
    resolve(root, "package-lock.json"),
    '{"name":"pivan-test","version":"1.2.3","lockfileVersion":3,"packages":{"":{"version":"1.2.3"}}}\n',
  );
  writeFileSync(resolve(root, "src-tauri/tauri.conf.json"), '{"version":"1.2.3"}\n');
  writeFileSync(
    resolve(root, "src-tauri/Cargo.toml"),
    '[package]\nname = "pivan"\nversion = "1.2.3"\n',
  );
  writeFileSync(
    resolve(root, "src-tauri/Cargo.lock"),
    '[[package]]\nname = "pivan"\nversion = "1.2.3"\n',
  );
  writeExecutable(resolve(root, "installer/pivan_prereq_setup.sh"), "#!/bin/sh\nexit 0\n");
  for (const path of [
    "installer/pivan_git_tools_setup.sh",
    "tools/pivan-harness/managed_tools.py",
    "tools/pivan-harness/app_interface.py",
    "tools/pivan-harness/runtime_context.py",
  ]) {
    copyFileSync(resolve(repoRoot, path), resolve(root, path));
  }
  copyFileSync(
    resolve(repoRoot, "installer/pivan_managed_layout.sh"),
    resolve(root, "installer/pivan_managed_layout.sh"),
  );
  copyFileSync(
    resolve(repoRoot, "installer/pivan-python-requirements.txt"),
    resolve(root, "installer/pivan-python-requirements.txt"),
  );
  writeExecutable(resolve(root, "tools/pivan-harness/cli.py"), "#!/usr/bin/env python3\n");
  writeExecutable(
    resolve(root, "tools/pivan-harness/check-launcher-collision.sh"),
    "#!/bin/sh\nexit 0\n",
  );
  writeExecutable(
    resolve(root, "install-prod.sh"),
    `#!/bin/bash
set -eu
printf '%s\\n' "$@" > install-args.txt
if [ "\${PIVAN_TEST_INSTALL_STATUS:-0}" -ne 0 ]; then
  exit "\${PIVAN_TEST_INSTALL_STATUS}"
fi
app_path=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--app-path" ]; then
    app_path="$2"
    shift 2
  else
    shift
  fi
done
mkdir -p "$app_path"
`,
  );
  spawnSync("git", ["init", "-q", root]);

  return root;
}

function fakeUnifiedInstallerToolDir() {
  const dir = fakeToolDir();
  writeExecutable(
    resolve(dir, "npm"),
    '#!/bin/sh\nif [ "$*" = "run version:check" ]; then exit 0; fi\necho "unexpected npm fixture args: $*" >&2\nexit 97\n',
  );
  writeExecutable(
    resolve(dir, "pkgbuild"),
    `#!/bin/sh
printf 'pkgbuild\\n' >> pkgbuild-calls.txt
printf '%s\\n' "$@" > pkgbuild-args.txt
if [ "\${PIVAN_TEST_PKGBUILD_STATUS:-0}" -ne 0 ]; then exit "\${PIVAN_TEST_PKGBUILD_STATUS}"; fi
for arg in "$@"; do output="$arg"; done
mkdir -p "$(dirname "$output")"
: > "$output"
`,
  );
  writeExecutable(resolve(dir, "pkgutil"), "#!/bin/sh\necho 'Package is unsigned'\n");
  return dir;
}

const versionFiles = [
  "package.json",
  "package-lock.json",
  "src-tauri/tauri.conf.json",
  "src-tauri/Cargo.toml",
  "src-tauri/Cargo.lock",
];

function versionSnapshot(root: string) {
  return versionFiles.map((path) => readFileSync(resolve(root, path)));
}

function runUnifiedInstallerFixture(
  root: string,
  args: string[],
  extraEnv: Record<string, string> = {},
) {
  const tools = fakeUnifiedInstallerToolDir();
  const backupRoot = resolve(root, "version-backups");
  mkdirSync(backupRoot);
  const result = spawnSync(
    "bash",
    [resolve(root, "scripts/package-unified-installer-pkg.sh"), ...args],
    {
      encoding: "utf8",
      timeout: 10_000,
      env: {
        ...process.env,
        PATH: `${tools}:${process.env.PATH ?? ""}`,
        TMPDIR: backupRoot,
        NPM_CONFIG_UPDATE_NOTIFIER: "false",
        ...extraEnv,
      },
    },
  );
  const remainingBackups = readdirSync(backupRoot).filter((name) =>
    name.startsWith("pivan-version-backup."),
  );
  return { backupRoot, remainingBackups, result };
}

function fakePrereqInstallToolDir() {
  const dir = tempFixture("pivan-prereq-install-tools-");
  mkdirSync(resolve(dir, "bin"));
  for (const [tool, version] of [
    ["git", "2.55.0"],
    ["gh", "2.98.0"],
  ]) {
    writeExecutable(resolve(dir, tool), `#!/bin/sh\necho ${tool} version ${version}\n`);
    copyFileSync(resolve(dir, tool), resolve(dir, "bin", tool));
  }
  writeExecutable(
    resolve(dir, "brew"),
    `#!/bin/sh
if [ "$1" = "--prefix" ]; then
  echo ${shellQuote(dir)}
  exit 0
fi
echo "Unexpected Homebrew action: $*" >&2
exit 42
`,
  );
  const pythonBinDir = resolve(dir, "bin");
  mkdirSync(pythonBinDir, { recursive: true });
  writeExecutable(
    resolve(pythonBinDir, "python3.12"),
    `#!/bin/sh
while [ "$1" = "-I" ] || [ "$1" = "-B" ]; do shift; done
case "$1" in *managed_tools.py) exec ${shellQuote(policyPython)} -I -B "$@" ;; esac
if [ "$1" = "-c" ]; then
  case "$2" in
    *"import os,"*|*"import json,sys"*) exec ${shellQuote(policyPython)} -I -B "$@" ;;
  esac
  exit 0
fi
if [ "$1" = "-m" ] && [ "$2" = "venv" ]; then
  mkdir -p "$3/bin"
  cp "$0" "$3/bin/python3"
  exit 0
fi
echo Python 3.12.14
`,
  );
  return dir;
}

describe("Pivan prerequisite packaging scripts", () => {
  it("shares the package-owned Python contract between readiness and RPC without discovery", () => {
    const runtime = readFileSync(resolve(repoRoot, "src-tauri/src/harness_runtime.rs"), "utf8");
    const readiness = readFileSync(resolve(repoRoot, "src-tauri/src/prerequisite_ops.rs"), "utf8");
    const readinessPolicy = readFileSync(
      resolve(repoRoot, "src-tauri/crates/pivan-domain/src/readiness.rs"),
      "utf8",
    );
    const rpc = readFileSync(resolve(repoRoot, "src-tauri/src/pi_rpc_ops.rs"), "utf8");
    expect(runtime).toContain("/Library/Pivan/python/bin/python3");
    expect(runtime).toContain("/Library/Pivan/harness/runtime");
    expect(rpc).toContain("PathBuf::from(INSTALLED_HARNESS_RUNTIME)");
    expect(readinessPolicy).toContain("const REQUIRED_PYTHON_VERSION: (u64, u64) = (3, 12)");
    expect(readinessPolicy).toContain("Some(REQUIRED_PYTHON_VERSION.0)");
    expect(readinessPolicy).toContain("Some(REQUIRED_PYTHON_VERSION.1)");
    expect(readiness).toContain("evaluate_managed_python(program, &run)");
    expect(rpc).toContain(
      "use crate::harness_runtime::{INSTALLED_HARNESS_PYTHON, INSTALLED_HARNESS_RUNTIME}",
    );
    expect(readiness).toContain("check_managed_python(INSTALLED_HARNESS_PYTHON");
    const probe = readiness.match(/^fn check_managed_python\([\s\S]*?^}/m)?.[0];
    expect(probe).toBeDefined();
    expect(probe).toContain("run_resolved_command(");
    expect(probe).toContain("evaluate_managed_python(program, &run)");
    expect(probe).not.toContain("run_command(");
    expect(probe).not.toContain("resolved_path");
    expect(probe).not.toContain("brew install python");
  });
  it("prints the safe setup action matrix in dry-run mode without mutating", () => {
    const result = spawnSync("bash", [setupScript, "--dry-run"], { encoding: "utf8" });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Pivan prerequisite setup action matrix");
    expect(result.stdout).toContain("Git/gh    verify shared numeric minimum policy");
    expect(result.stdout).not.toContain("Node.js   detect");
    expect(result.stdout).not.toContain("brew install node");
    expect(result.stdout).not.toContain("npm");
    const help = spawnSync("bash", [setupScript, "--help"], { encoding: "utf8" });
    expect(help.status).toBe(0);
    expect(help.stdout).toContain("Check Git, gh, isolated Python");
    expect(help.stdout).toContain("no Node.js is installed or required");
    expect(help.stdout).not.toContain("npm");
    expect(result.stdout).toContain("console user's normal login shell");
    expect(result.stdout).toContain("System Pi is never installed by this setup");
    expect(result.stdout).toContain("Secrets   never written");
    expect(result.stdout).toContain("Dry run complete; no changes were made.");
  });

  it("verifies the managed harness Python even when an older python3 is first in PATH", () => {
    const tools = tempFixture("pivan-prereq-python-tools-");
    const managedRoot = realpathSync(tempFixture("pivan-managed-python-"));
    const managedPython = resolve(managedRoot, "python/bin/python3");
    mkdirSync(dirname(managedPython), { recursive: true });
    writeExecutable(
      resolve(tools, "python3"),
      '#!/bin/sh\nif [ "$1" = "-c" ]; then exit 1; fi\necho Python 3.8.2\n',
    );
    writeExecutable(
      managedPython,
      '#!/bin/sh\nif [ "$1" = "-c" ]; then exit 0; fi\necho Python 3.12.14\n',
    );

    const result = spawnSync("bash", [setupScript, "--verify"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${tools}:${process.env.PATH ?? ""}`,
        PIVAN_MANAGED_HARNESS_PYTHON: managedPython,
      },
    });

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain(`FOUND: Pivan-managed harness Python at ${managedPython}`);
    expect(result.stdout).toContain("required 3.12");
    expect(result.stdout).not.toContain("FOUND: python3 at " + resolve(tools, "python3"));
  }, 20_000);

  it("installs and verifies with no Node or npm on PATH, leaving system Pi optional", () => {
    const tools = fakePrereqInstallToolDir();
    const tempRoot = realpathSync(tempFixture("pivan-prereq-install-"));
    const logPath = resolve(tempRoot, "prerequisites.log");
    const managedPython = resolve(tempRoot, "managed/python/bin/python3");
    const path = [tools, ...(process.env.PATH ?? "").split(":")]
      .filter((dir) => dir && !existsSync(resolve(dir, "npm")) && !existsSync(resolve(dir, "node")))
      .join(":");
    const env = {
      ...process.env,
      PATH: path,
      PIVAN_PREREQ_FORCE_PI_MISSING: "1",
      PIVAN_MANAGED_HARNESS_PYTHON: managedPython,
      PIVAN_MANAGED_GIT_TOOLS_ROOT: resolve(tempRoot, "managed/git-tools"),
    };
    const result = spawnSync("/bin/bash", [setupScript, "--install", "--log", logPath], {
      encoding: "utf8",
      env,
    });

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(result.stdout).toContain(
      "Pi CLI is not available in the console user's normal login shell",
    );
    expect(result.stdout).toContain(
      "GUI RPC uses bundled Pi by default and does not require system Pi",
    );
    expect(result.stdout).not.toMatch(/Node\.js|brew install node|^(?:FOUND|MISSING): node\b/m);
    expect(result.stdout).not.toMatch(/^(?:FOUND|MISSING): npm\b|npm install/m);
    expect(result.stdout).toContain("SUMMARY: failed_actions=0 deferred_actions=0");
    const managedShim = readFileSync(managedPython, "utf8");
    expect(managedShim).toContain("exec '");
    expect(managedShim).toContain("/environments/env.");
    expect(managedShim).toContain('/bin/python3\' "$@"');

    const verify = spawnSync("/bin/bash", [setupScript, "--verify"], { encoding: "utf8", env });
    expect(verify.status, `${verify.stdout}\n${verify.stderr}`).toBe(0);
    expect(verify.stdout).not.toMatch(/^(?:FOUND|MISSING): (?:node|npm)\b/m);
    expect(verify.stdout).toContain("VERIFY: all required prerequisite tools were found.");
  }, 30_000);

  it("packages the same pinned Python dependency manifest in both installer paths", () => {
    for (const script of [packageScript, unifiedInstallerScript]) {
      expect(readFileSync(script, "utf8")).toContain(
        'cp installer/pivan-python-requirements.txt "$INSTALL_DIR/pivan-python-requirements.txt"',
      );
    }
  });

  it("guards both payloads before extraction and executes archive-owned setup inputs", () => {
    for (const script of [packageScript, unifiedInstallerScript]) {
      const source = readFileSync(script, "utf8");
      expect(source).toContain('INSTALL_DIR="$PAYLOAD_ROOT/Library/Pivan/prerequisites"');
      expect(source).toContain('cat >"$PREINSTALL"');
      expect(source.match(/pivan_prepare_install_layout \/Library\/Pivan/g)).toHaveLength(2);
      expect(source).toContain('SETUP_SCRIPT="$SCRIPT_DIR/pivan_prereq_setup.sh"');
      expect(source).toContain(
        'installer/pivan_managed_layout.sh installer/pivan-python-requirements.txt "$SCRIPTS_DIR/"',
      );
      expect(source).toContain("--ownership recommended");
      expect(source).not.toContain("/usr/local/share/pivan");
    }
  });

  it("dry-runs the prerequisite PKG builder and setup helper", () => {
    const tools = fakeToolDir();
    const outputDir = tempFixture("pivan-prereq-pkg-");
    const result = spawnSync("bash", [packageScript, "--dry-run", "--output-dir", outputDir], {
      encoding: "utf8",
      env: { ...process.env, PATH: `${tools}:${process.env.PATH ?? ""}` },
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("setup_script=installer/pivan_prereq_setup.sh");
    expect(result.stdout).toContain("Pivan prerequisite setup action matrix");
    expect(result.stdout).toContain("would create:");
    expect(result.stdout).toContain("Pivan.Prerequisites_");
  }, 20_000);

  it("dry-runs the unified one-step installer builder and reuses the setup helper", () => {
    const tools = fakeToolDir();
    const outputDir = tempFixture("pivan-unified-installer-");
    const result = spawnSync(
      "bash",
      [unifiedInstallerScript, "--dry-run", "--no-sign", "--output-dir", outputDir],
      {
        encoding: "utf8",
        env: { ...process.env, PATH: `${tools}:${process.env.PATH ?? ""}` },
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("payload_app_path=/Applications/Pivan.app");
    expect(result.stdout).toContain("setup_script=installer/pivan_prereq_setup.sh");
    expect(result.stdout).toContain("Pivan prerequisite setup action matrix");
    expect(result.stdout).toContain("would create:");
    expect(result.stdout).toContain("Install.Pivan_");
    expect(result.stdout).toContain("Operator-facing artifact: Install Pivan.pkg");
  });

  it("resolves unified installer signing identities for fallback, override, and no-sign cases", () => {
    const fallbackRoot = unifiedInstallerFixture();
    const fallback = runUnifiedInstallerFixture(fallbackRoot, [
      "--print-config",
      "--sign-app",
      "Apple Development: Example (TEAMID)",
    ]);
    expect(fallback.result.status, `${fallback.result.stdout}\n${fallback.result.stderr}`).toBe(0);
    expect(fallback.result.stdout).toContain(
      "app_sign_identity=Apple Development: Example (TEAMID)",
    );
    expect(fallback.result.stdout).toContain(
      "installer_sign_identity=Apple Development: Example (TEAMID)",
    );

    const overrideRoot = unifiedInstallerFixture();
    const override = runUnifiedInstallerFixture(overrideRoot, [
      "--print-config",
      "--sign-app",
      "Apple Development: Example (TEAMID)",
      "--sign-installer",
      "Developer ID Installer: Example (TEAMID)",
    ]);
    expect(override.result.status, `${override.result.stdout}\n${override.result.stderr}`).toBe(0);
    expect(override.result.stdout).toContain(
      "installer_sign_identity=Developer ID Installer: Example (TEAMID)",
    );

    const noSignRoot = unifiedInstallerFixture();
    const noSign = runUnifiedInstallerFixture(noSignRoot, ["--print-config", "--no-sign"], {
      PIVAN_CODESIGN_IDENTITY: "Apple Development: Example (TEAMID)",
      PIVAN_INSTALLER_SIGN_IDENTITY: "Developer ID Installer: Example (TEAMID)",
    });
    expect(noSign.result.status, `${noSign.result.stdout}\n${noSign.result.stderr}`).toBe(0);
    expect(noSign.result.stdout).toContain("app_sign_identity=<none>");
    expect(noSign.result.stdout).toContain("installer_sign_identity=<none>");
    expect(noSign.result.stdout).toContain("no_sign=1");
  });

  it("retains app signing, ignores installer environment and creates only one unsigned PKG", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(
      root,
      [
        "--skip-build",
        "--unsigned-installer",
        "--sign-app",
        "Codexa Pivan",
        "--pkg-path",
        resolve(root, "output with spaces/Final.pkg"),
      ],
      { PIVAN_INSTALLER_SIGN_IDENTITY: "Environment Installer" },
    );
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(readFileSync(resolve(root, "install-args.txt"), "utf8").split("\n")).toContain("--sign");
    expect(readFileSync(resolve(root, "install-args.txt"), "utf8")).toContain("Codexa Pivan");
    expect(readFileSync(resolve(root, "pkgbuild-calls.txt"), "utf8")).toBe("pkgbuild\n");
    expect(readFileSync(resolve(root, "pkgbuild-args.txt"), "utf8").split("\n")).not.toContain(
      "--sign",
    );
  });

  it.each([
    ["--unsigned-installer", "--sign-installer", "Installer"],
    ["--sign-installer", "Installer", "--unsigned-installer"],
    ["--unsigned-installer", "--no-sign"],
    ["--no-sign", "--unsigned-installer"],
    ["--no-sign", "--unsigned-installer", "--sign-app", "App"],
  ])("rejects conflicting unsigned installer flags before effects: %j", (...args) => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(root, args, { PIVAN_CODESIGN_IDENTITY: "App" });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("conflicts");
    expect(readdirSync(root)).not.toContain("install-args.txt");
    expect(readdirSync(root)).not.toContain("pkgbuild-calls.txt");
  });

  it("requires an app identity for the explicit unsigned installer profile", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(root, ["--unsigned-installer"], {
      PIVAN_CODESIGN_IDENTITY: "",
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("requires --sign-app");
  });

  it("accepts the app identity environment with unsigned installer independent of flag order", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(
      root,
      ["--unsigned-installer", "--print-config"],
      {
        PIVAN_CODESIGN_IDENTITY: "Codexa Pivan",
        PIVAN_INSTALLER_SIGN_IDENTITY: "Ignored",
      },
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("app_sign_identity=Codexa Pivan");
    expect(result.stdout).toContain("installer_sign_identity=<none>");
    expect(result.stdout).toContain("unsigned_installer=1");
  });

  it("preserves pkgbuild failure and restores temporary version on the new signing profile", () => {
    const root = unifiedInstallerFixture();
    const before = versionSnapshot(root);
    const { result } = runUnifiedInstallerFixture(
      root,
      ["--version", "9.8.7", "--sign-app", "Codexa Pivan", "--unsigned-installer", "--skip-build"],
      { PIVAN_TEST_PKGBUILD_STATUS: "43" },
    );
    expect(result.status).toBe(43);
    expect(versionSnapshot(root)).toEqual(before);
    expect(readFileSync(resolve(root, "pkgbuild-calls.txt"), "utf8")).toBe("pkgbuild\n");
  });

  it("preserves explicit separate app and installer signing dispatch", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(root, [
      "--skip-build",
      "--sign-app",
      "App Signer",
      "--sign-installer",
      "Installer Signer",
    ]);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(readFileSync(resolve(root, "install-args.txt"), "utf8")).toContain("App Signer");
    expect(readFileSync(resolve(root, "pkgbuild-args.txt"), "utf8")).toContain(
      "--sign\nInstaller Signer\n",
    );
  });

  it("does not package after app staging/signing fails on the unsigned installer profile", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(
      root,
      ["--skip-build", "--unsigned-installer", "--sign-app", "App Signer"],
      { PIVAN_TEST_INSTALL_STATUS: "42" },
    );
    expect(result.status).toBe(42);
    expect(readdirSync(root)).not.toContain("pkgbuild-calls.txt");
  });

  it("generates a deterministic pivan-harness launcher for the managed Python path", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(root, [
      "--no-sign",
      "--skip-build",
      "--output-dir",
      resolve(root, "output"),
    ]);

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const launcher = readFileSync(
      resolve(root, "tmp/unified-installer-pkg/payload/usr/local/bin/pivan-harness"),
      "utf8",
    );
    expect(launcher).toContain("/Library/Pivan/python/bin/python3");
    expect(launcher).toContain("/Library/Pivan/harness/cli.py");
    expect(launcher).toContain("PIVAN_HARNESS_PYTHON");
    expect(launcher).toContain("Pivan-managed Python runtime is missing or unsupported");
    expect(launcher).toContain('exec "$pivan_harness_python" "$pivan_harness_cli" "$@"');
    expect(launcher).not.toContain("/usr/local/share/pivan-harness");
    expect(launcher).not.toContain("/opt/homebrew/bin/python3");
    expect(launcher).not.toContain("command -v python3");
    for (const module of ["app_interface.py", "runtime_context.py"]) {
      expect(
        readFileSync(
          resolve(root, "tmp/unified-installer-pkg/payload/Library/Pivan/harness", module),
          "utf8",
        ),
      ).toBe(readFileSync(resolve(repoRoot, "tools/pivan-harness", module), "utf8"));
    }
  });

  it.each(["app_interface.py", "runtime_context.py"])(
    "rejects a package missing the shared/app module %s",
    (module) => {
      const root = unifiedInstallerFixture();
      rmSync(resolve(root, "tools/pivan-harness", module));
      const { result } = runUnifiedInstallerFixture(root, [
        "--no-sign",
        "--skip-build",
        "--output-dir",
        resolve(root, "output"),
      ]);
      expect(result.status).not.toBe(0);
      expect(`${result.stdout}\n${result.stderr}`).toContain("Pivan harness package is incomplete");
    },
  );

  it("does not package the retired harness reference payload", () => {
    const root = unifiedInstallerFixture();
    const { result } = runUnifiedInstallerFixture(root, [
      "--no-sign",
      "--skip-build",
      "--output-dir",
      resolve(root, "output"),
    ]);
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    const harness = resolve(root, "tmp/unified-installer-pkg/payload/Library/Pivan/harness");
    expect(existsSync(resolve(harness, "reference_docs.py"))).toBe(false);
    expect(existsSync(resolve(harness, "references"))).toBe(false);
  });

  it("preserves seeded selected-workspace state while staging the unified installer payload", () => {
    const root = unifiedInstallerFixture();
    const home = tempFixture("pivan-selected-workspace-home-");
    const stateDir = resolve(home, "Library/Application Support/com.pivan.app");
    const statePath = resolve(stateDir, "workspace.json");
    mkdirSync(stateDir, { recursive: true });
    writeFileSync(statePath, '{"workspaceRoot":"/tmp/pivan-workspace"}\n');

    const { result } = runUnifiedInstallerFixture(
      root,
      ["--no-sign", "--skip-build", "--output-dir", resolve(root, "output")],
      { HOME: home },
    );

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(readFileSync(statePath, "utf8")).toBe('{"workspaceRoot":"/tmp/pivan-workspace"}\n');

    const generatedPreinstall = readFileSync(
      resolve(root, "tmp/unified-installer-pkg/scripts/preinstall"),
      "utf8",
    );
    const generatedPostinstall = readFileSync(
      resolve(root, "tmp/unified-installer-pkg/scripts/postinstall"),
      "utf8",
    );
    expect(`${generatedPreinstall}\n${generatedPostinstall}`).not.toContain("workspace.json");
    expect(`${generatedPreinstall}\n${generatedPostinstall}`).not.toContain(
      "Application Support/com.pivan.app",
    );
  });

  it.each([
    ["same-version", "1.2.3"],
    ["different-version", "9.8.7"],
  ])("restores version files after a successful %s override package flow", (_scenario, version) => {
    const root = unifiedInstallerFixture();
    const before = versionSnapshot(root);
    const { remainingBackups, result } = runUnifiedInstallerFixture(root, [
      "--version",
      version,
      "--no-sign",
      "--skip-build",
      "--output-dir",
      resolve(root, "output"),
    ]);

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(versionSnapshot(root)).toEqual(before);
    expect(remainingBackups).toEqual([]);
  });

  it("restores version files and preserves an induced post-override failure status", () => {
    const root = unifiedInstallerFixture();
    const before = versionSnapshot(root);
    const { remainingBackups, result } = runUnifiedInstallerFixture(
      root,
      ["--version", "9.8.7", "--no-sign", "--skip-build"],
      { PIVAN_TEST_INSTALL_STATUS: "42" },
    );

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(42);
    expect(result.stdout).toContain("Restored source version files to 1.2.3");
    expect(versionSnapshot(root)).toEqual(before);
    expect(remainingBackups).toEqual([]);
  });

  it("persists an explicit version override without creating a temporary backup", () => {
    const root = unifiedInstallerFixture();
    const { remainingBackups, result } = runUnifiedInstallerFixture(root, [
      "--version",
      "9.8.7",
      "--persist-version",
      "--no-sign",
      "--skip-build",
      "--output-dir",
      resolve(root, "output"),
    ]);

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    for (const contents of versionSnapshot(root)) {
      expect(contents.toString()).toContain("9.8.7");
      expect(contents.toString()).not.toContain("1.2.3");
    }
    expect(remainingBackups).toEqual([]);
  }, 20_000);

  it.each([
    ["no override", ["--no-sign", "--skip-build"]],
    ["dry-run override", ["--version", "9.8.7", "--dry-run", "--no-sign"]],
  ])("does not mutate version files or create a backup for %s", (_scenario, args) => {
    const root = unifiedInstallerFixture();
    const before = versionSnapshot(root);
    const { remainingBackups, result } = runUnifiedInstallerFixture(root, args);

    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    expect(versionSnapshot(root)).toEqual(before);
    expect(remainingBackups).toEqual([]);
  });

  it("documents both support and unified installer packaging helpers", () => {
    const dmgResult = spawnSync("bash", [dmgScript, "--help"], { encoding: "utf8" });
    const unifiedResult = spawnSync("bash", [unifiedInstallerScript, "--help"], {
      encoding: "utf8",
    });

    expect(dmgResult.status).toBe(0);
    expect(dmgResult.stdout).toContain("--include-prerequisite-pkg");
    expect(dmgResult.stdout).toContain("Pivan Prerequisites.pkg");
    expect(dmgResult.stdout).toContain("--prerequisite-pkg PATH");
    expect(unifiedResult.status).toBe(0);
    expect(unifiedResult.stdout).toContain("one operator-facing macOS installer PKG");
    expect(unifiedResult.stdout).toContain("--sign-app IDENTITY");
    expect(unifiedResult.stdout).toContain("--sign-installer IDENTITY");
  });
});
