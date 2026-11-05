import { createHash } from "node:crypto";
import {
  constants,
  closeSync,
  fstatSync,
  openSync,
  readSync,
  statSync,
  accessSync,
  realpathSync,
} from "node:fs";
import { basename, isAbsolute } from "node:path";

export type SpawnContext = {
  command: string;
  cwd: string;
  env: Record<string, string | undefined>;
};
export type BoundBashContext = {
  command: string;
  cwd: string;
  env: Record<string, string | undefined>;
  literals: Record<string, string>;
  observationTime: string;
};
export type ContextBinding =
  { outcome: "complete"; context: BoundBashContext } | { outcome: "unknown"; reasonCode: string };

const LITERAL_NAMES = new Set([
  "PIVAN_WORKSPACE_ROOT",
  "PIVAN_REPOSITORIES_ROOT",
  "PIVAN_WORKTREE_ROOT",
  "PIVAN_HARNESS_PYTHON",
  "PIVAN_TASK_PATH",
  "PIVAN_EPIC_ID",
  "PIVAN_EPIC_PATH",
  "PIVAN_REPO_NAME",
  "PIVAN_REPO_PATH",
]);
const unknown = (reasonCode: string): ContextBinding => ({ outcome: "unknown", reasonCode });

/** Fixed platform utility identities, never authority by basename or PATH shadows. */
export function trustedSystemExecutable(
  name: string,
  cwd: string,
  env: BoundBashContext["env"],
): boolean {
  if (["pwd", "printf", "cd"].includes(name)) return true;
  const expected: Record<string, string> = {
    ls: "/bin/ls",
    grep: "/usr/bin/grep",
    find: "/usr/bin/find",
    head: "/usr/bin/head",
    tail: "/usr/bin/tail",
    wc: "/usr/bin/wc",
    git: "/usr/bin/git",
  };
  const family = basename(name);
  if (!expected[family]) return false;
  try {
    let selected: string | undefined;
    if (name.includes("/")) selected = isAbsolute(name) ? name : `${cwd}/${name}`;
    else
      for (const directory of (env.PATH || "").split(":")) {
        if (!isAbsolute(directory)) return false;
        const candidate = `${directory}/${name}`;
        try {
          accessSync(candidate, constants.X_OK);
          selected = candidate;
          break;
        } catch {
          /* absent entry */
        }
      }
    if (!selected || realpathSync.native(selected) !== realpathSync.native(expected[family]))
      return false;
    const stat = statSync(selected);
    return stat.isFile() && stat.uid === 0 && (stat.mode & 0o022) === 0;
  } catch {
    return false;
  }
}

function boundedRegularFile(path: string, max: number): Buffer {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > max) throw new Error("invalid context file");
    const bytes = Buffer.alloc(max + 1);
    let count = 0;
    while (count <= max) {
      const read = readSync(fd, bytes, count, max + 1 - count, null);
      if (!read) break;
      count += read;
    }
    if (count > max) throw new Error("context limit");
    return bytes.subarray(0, count);
  } finally {
    closeSync(fd);
  }
}

/**
 * This runs at the existing delegate's spawn boundary, without executing any
 * candidate/prefix/startup. The native generator is the trust owner of startup
 * semantics, not a user-supplied hash or a later origin receipt. Version 1 only
 * changes PATH and allowlisted Pivan exports, and uses isolated Python imports.
 * Dynamic aliases are intentionally absent. Check-time facts have a TOCTOU race.
 */
export function bindBashContext(
  spawn: SpawnContext,
  options: {
    shellPath?: string;
    configuredPrefix?: string;
    userCommand: string;
    // Only the compiled Pivan observer may supply its exact authored preamble.
    internalPrefix?: string;
    manifestPath?: string;
  },
): ContextBinding {
  if (process.platform !== "darwin" && process.platform !== "linux")
    return unknown("shell-platform");
  if (options.shellPath && options.shellPath !== "/bin/bash") return unknown("shell-custom");
  if (options.configuredPrefix) return unknown("shell-prefix");
  try {
    const shell = statSync("/bin/bash");
    if (!shell.isFile() || shell.uid !== 0 || shell.mode & 0o022) return unknown("shell-untrusted");
  } catch {
    return unknown("shell-unavailable");
  }
  const expected = options.internalPrefix
    ? `${options.internalPrefix}\n${options.userCommand}`
    : options.userCommand;
  if (spawn.command !== expected) return unknown("command-mismatch");
  if (!isAbsolute(spawn.cwd)) return unknown("cwd-missing");
  // These can change startup/command interpretation or load foreign code. Python
  // module-path variables are ignored by the generator's -I helpers, not sourced.
  for (const [name, value] of Object.entries(spawn.env)) {
    if (
      value &&
      (/^\s*\(\)\s*\{/.test(value) ||
        /^(?:BASH_FUNC_|LD_|DYLD_)/.test(name) ||
        ["SHELLOPTS", "BASHOPTS", "ENV", "BASH_COMPAT", "BASH_ARGV0", "POSIXLY_CORRECT"].includes(
          name,
        ))
    )
      return unknown("ambient-shell-effects");
  }
  const startup = spawn.env.BASH_ENV;
  if (!startup) {
    if (options.internalPrefix) return unknown("observer-startup-missing");
    return {
      outcome: "complete",
      context: {
        ...spawn,
        command: options.userCommand,
        literals: {},
        observationTime: new Date().toISOString(),
      },
    };
  }
  const manifestPath = options.manifestPath;
  if (!manifestPath || !isAbsolute(startup) || !isAbsolute(manifestPath))
    return unknown("startup-unbound");
  try {
    const value = JSON.parse(boundedRegularFile(manifestPath, 64 * 1024).toString("utf8"));
    if (
      value?.schemaVersion !== 1 ||
      value.kind !== "pivan-bash-startup-v1" ||
      value.startupPath !== startup ||
      typeof value.startupSha256 !== "string" ||
      !/^[0-9a-f]{64}$/.test(value.startupSha256) ||
      typeof value.pathPrepend !== "string" ||
      !isAbsolute(value.pathPrepend) ||
      value.pathPrepend.includes(":") ||
      typeof value.pythonBin !== "string" ||
      !isAbsolute(value.pythonBin) ||
      !spawn.env.PATH?.split(":").includes(value.pythonBin) ||
      !value.literals ||
      typeof value.literals !== "object" ||
      Array.isArray(value.literals)
    )
      return unknown("startup-manifest-invalid");
    const digest = createHash("sha256")
      .update(boundedRegularFile(startup, 256 * 1024))
      .digest("hex");
    if (digest !== value.startupSha256) return unknown("startup-changed");
    const literals: Record<string, string> = {};
    for (const [name, literal] of Object.entries(value.literals)) {
      if (
        !LITERAL_NAMES.has(name) ||
        typeof literal !== "string" ||
        literal.length > 8192 ||
        /[\0\r\n]/.test(literal)
      )
        return unknown("startup-literals-invalid");
      literals[name] = literal;
    }
    return {
      outcome: "complete",
      context: {
        command: options.userCommand,
        cwd: spawn.cwd,
        env: { ...spawn.env, ...literals, PATH: `${value.pathPrepend}:${spawn.env.PATH}` },
        literals,
        observationTime: new Date().toISOString(),
      },
    };
  } catch {
    return unknown("startup-unavailable");
  }
}
