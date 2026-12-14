// @vitest-environment node
import { afterEach, describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindBashContext, type SpawnContext } from "../piExtensions/toolBoundaryContext";

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "pivan-context-"));
  roots.push(root);
  const startup = join(root, "context.sh");
  const manifestPath = join(root, "context.boundary-context.json");
  const pythonBin = join(root, "python-bin");
  const content = "# Synthetic native-contract fixture, never executed\n";
  writeFileSync(startup, content);
  const manifest = {
    schemaVersion: 1,
    kind: "pivan-bash-startup-v1",
    startupPath: startup,
    startupSha256: createHash("sha256").update(content).digest("hex"),
    pathPrepend: join(root, "git-bin"),
    pythonBin,
    literals: { PIVAN_WORKSPACE_ROOT: root, PIVAN_REPO_NAME: "repo's-name" },
  };
  const publish = () => writeFileSync(manifestPath, JSON.stringify(manifest));
  publish();
  const spawn: SpawnContext = {
    command: "pwd -P",
    cwd: root,
    env: {
      PATH: `${pythonBin}:/usr/bin:/bin`,
      BASH_ENV: startup,
      PIVAN_SOURCE_WORKTREE: "/stale/alias",
      PIVAN_WORKSPACE_ROOT: "/stale/workspace",
    },
  };
  const options = {
    shellPath: "/bin/bash",
    configuredPrefix: undefined,
    userCommand: "pwd -P",
    manifestPath,
  };
  return { root, startup, manifestPath, manifest, spawn, options, publish };
}

describe("native-owned bounded startup contract", () => {
  it("does not trust legacy inherited function encodings under ordinary variable names", () => {
    const f = fixture();
    f.spawn.env.pwd = "() { printf synthetic; }";
    expect(bindBashContext(f.spawn, f.options)).toMatchObject({
      outcome: "unknown",
      reasonCode: "ambient-shell-effects",
    });
  });
  it("models declared PATH/literals without evaluating startup or adopting stale aliases", () => {
    const f = fixture();
    const result = bindBashContext(f.spawn, f.options);
    expect(result.outcome).toBe("complete");
    if (result.outcome !== "complete") throw new Error("binding failed");
    expect(result.context.cwd).toBe(f.root);
    expect(result.context.env.PATH).toBe(`${f.manifest.pathPrepend}:${f.spawn.env.PATH}`);
    expect(result.context.literals).toEqual(f.manifest.literals);
    expect(result.context.literals.PIVAN_SOURCE_WORKTREE).toBeUndefined();
    expect(result.context.env.PIVAN_WORKSPACE_ROOT).toBe(f.root);
    expect(result.context.command).toBe("pwd -P");
    expect(result.context.observationTime).toMatch(/^\d{4}-/);
  });

  it("does not model a nested load as the full top-level startup", () => {
    const f = fixture();
    f.spawn.env.PIVAN_LOADED_SHELL_CONTEXT = `${f.startup}.other`;
    expect(bindBashContext(f.spawn, f.options).outcome).toBe("complete");
    f.spawn.env.PIVAN_LOADED_SHELL_CONTEXT = f.startup;
    expect(bindBashContext(f.spawn, f.options)).toEqual({
      outcome: "unknown",
      reasonCode: "startup-already-loaded",
    });
  });

  it("binds the exact delegate command and the compiled observer prefix separately", () => {
    const f = fixture();
    const internalPrefix = "# authored observer fixture";
    f.spawn.command = `${internalPrefix}\n${f.options.userCommand}`;
    expect(bindBashContext(f.spawn, { ...f.options, internalPrefix }).outcome).toBe("complete");
    f.spawn.command += "; extra";
    expect(bindBashContext(f.spawn, { ...f.options, internalPrefix })).toEqual({
      outcome: "unknown",
      reasonCode: "command-mismatch",
    });
  });

  it("fails closed across context refresh/replaced bytes, and accepts only a matching new pair", () => {
    const f = fixture();
    writeFileSync(f.startup, "# refreshed startup\n");
    expect(bindBashContext(f.spawn, f.options)).toEqual({
      outcome: "unknown",
      reasonCode: "startup-changed",
    });
    f.manifest.startupSha256 = createHash("sha256").update("# refreshed startup\n").digest("hex");
    f.publish();
    expect(bindBashContext(f.spawn, f.options).outcome).toBe("complete");
  });

  it.each([
    ["custom shell", "shell-custom"],
    ["user prefix", "shell-prefix"],
    ["missing manifest", "startup-unavailable"],
    ["missing interpreter adapter", "startup-manifest-invalid"],
    ["relative cwd", "cwd-missing"],
    ["unbound startup", "startup-unbound"],
  ])("does not invent facts for %s", (scenario, reasonCode) => {
    const f = fixture();
    const options = { ...f.options };
    if (scenario === "custom shell") options.shellPath = "/custom/bash";
    if (scenario === "user prefix") Object.assign(options, { configuredPrefix: "cd /elsewhere" });
    if (scenario === "missing manifest") options.manifestPath += ".missing";
    if (scenario === "missing interpreter adapter") f.spawn.env.PATH = "/usr/bin:/bin";
    if (scenario === "relative cwd") f.spawn.cwd = "relative";
    if (scenario === "unbound startup") options.manifestPath = "relative.json";
    expect(bindBashContext(f.spawn, options)).toEqual({ outcome: "unknown", reasonCode });
  });

  it.each([
    "BASH_FUNC_pwd%%",
    "SHELLOPTS",
    "BASHOPTS",
    "ENV",
    "DYLD_INSERT_LIBRARIES",
    "LD_PRELOAD",
    "BASH_COMPAT",
    "POSIXLY_CORRECT",
  ])("rejects effect-changing ambient %s", (name) => {
    const f = fixture();
    f.spawn.env[name] = "untrusted";
    expect(bindBashContext(f.spawn, f.options)).toEqual({
      outcome: "unknown",
      reasonCode: "ambient-shell-effects",
    });
  });

  it("does not follow redirected manifests or execute malformed/oversized content", () => {
    const f = fixture();
    const alias = join(f.root, "alias.json");
    symlinkSync(f.manifestPath, alias);
    expect(bindBashContext(f.spawn, { ...f.options, manifestPath: alias }).outcome).toBe("unknown");
    for (const content of ["{", "null", "x".repeat(65537)]) {
      writeFileSync(f.manifestPath, content);
      expect(bindBashContext(f.spawn, f.options).outcome).toBe("unknown");
    }
  });

  it("rejects unknown manifest semantics and dynamic literals instead of widening authority", () => {
    const f = fixture();
    f.manifest.kind = "other-startup";
    f.publish();
    expect(bindBashContext(f.spawn, f.options).outcome).toBe("unknown");
    f.manifest.kind = "pivan-bash-startup-v1";
    Object.assign(f.manifest.literals, { PIVAN_SOURCE_WORKTREE: "/guessed" });
    f.publish();
    expect(bindBashContext(f.spawn, f.options)).toEqual({
      outcome: "unknown",
      reasonCode: "startup-literals-invalid",
    });
  });
});
