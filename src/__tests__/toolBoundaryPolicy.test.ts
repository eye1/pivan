// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { classifyBash, type PolicyContext } from "../piExtensions/toolBoundaryPolicy";
import { trustedSystemExecutable } from "../piExtensions/toolBoundaryContext";
import { canonicalObserver } from "../piExtensions/toolBoundaryPaths";
import { parseShell } from "../piExtensions/toolBoundaryParser";
import { pinShellParserClock, withParserClock } from "./factories/shellParserClock";

const parserRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../node_modules");
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function fixture() {
  const arena = mkdtempSync(join(tmpdir(), "pivan-policy-"));
  roots.push(arena);
  const workspace = join(arena, "workspace");
  const outside = join(arena, "outside");
  for (const path of [
    workspace,
    outside,
    join(workspace, "dir"),
    join(arena, "repos/repo"),
    join(arena, "trees/pivan/task"),
    join(arena, "skills"),
  ])
    mkdirSync(path, { recursive: true });
  writeFileSync(join(workspace, "file"), "fixture");
  writeFileSync(join(outside, "secret"), "synthetic data, not a secret");
  symlinkSync(outside, join(workspace, "escape"));
  symlinkSync(join(arena, "trees/pivan/task"), join(workspace, "source-alias"));
  const observe = canonicalObserver({
    workspaceRoot: workspace,
    repositoriesRoot: join(arena, "repos"),
    worktreeRoot: join(arena, "trees"),
    bundledSkillsRoot: join(arena, "skills"),
  });
  const context: PolicyContext = {
    command: "",
    cwd: workspace,
    env: { PATH: "/usr/bin:/bin" },
    literals: { PIVAN_WORKSPACE_ROOT: workspace },
    observationTime: "fixture",
    observe,
    trustedExecutable: () => true,
  };
  return { workspace, outside, arena, context, observe };
}

describe("structural bounded command semantics; all hostile strings remain data", () => {
  beforeEach(pinShellParserClock);

  it.each([
    "pwd -P",
    "printf '%s\\n' 'a b'",
    "printf '%s' abc' def'",
    "ls -l -- .",
    "grep -n -F -e 'a/b' -- file",
    "head -n 2 file",
    "tail -c 10 file",
    "wc -l file",
    "find -P . -maxdepth 2 -type f -name '*.ts' -print",
    "rg --no-config --no-ignore -n -- 'a/b' .",
    "printf '%s' 'quoted $(never-executed)'",
    "ls . | head -n 2",
    "pwd; ls file",
    "cd -P dir && ls .",
    'ls "${PIVAN_WORKSPACE_ROOT}/file"',
    "# comment\npwd -P",
  ])("permits supported scoped %s", async (command) => {
    const f = fixture();
    expect(await classifyBash(command, f.context, parserRoot)).toMatchObject({
      outcome: "permitted",
      syntaxSupported: true,
    });
  });

  it.each([
    "printf a$(pwd)",
    "printf `pwd`",
    "ls <(pwd)",
    "ls . &",
    "(pwd)",
    "{ pwd; }",
    "if true; then pwd; fi",
    "for x in a; do pwd; done",
    "f() { pwd; }; f",
    "ls *",
    "ls ~/file",
    'ls "${HOME:-/}"',
    "ls $PIVAN_WORKSPACE_ROOT",
    'ls "$UNRECORDED"',
    "pwd || ls .",
    "cd dir && ls .",
    "cd -P dir; ls .",
    "cd -P dir | ls .",
    "'cd' -P dir; ls file",
    "c\\d -P dir; ls file",
    "head -f file",
    "tail -F file",
    "grep -f file file",
    "grep -R pattern .",
    "rg --pre script pattern .",
    "find . -exec echo harmless {} ;",
    "find . -delete",
    "find . -fprint out",
    "find -L . -print",
    "printf -v variable value",
    "printf '%b' value",
    "printf '%n' value",
    "env ls .",
    "command ls .",
    "sudo ls .",
    "bash -c 'pwd'",
    "python3 -c 'print(1)'",
    "pwd > out",
    "head < file",
    "pwd 2>&1",
    "printf x <<EOF\ny\nEOF",
  ])("returns unknown, never partial permission, for %s", async (command) => {
    const f = fixture();
    expect((await classifyBash(command, f.context, parserRoot)).outcome).toBe("unknown");
  });

  it("forbids canonical escapes and forbidden siblings regardless of supported neighbors", async () => {
    const f = fixture();
    for (const command of [
      "ls ../outside",
      "head escape/secret",
      "pwd; ls ../outside",
      "ls . | head ../outside/secret",
      "unknown-tool; ls ../outside",
    ]) {
      expect((await classifyBash(command, f.context, parserRoot)).outcome).toBe("forbidden");
    }
    expect(
      (await classifyBash("printf '%s' '../outside/secret'", f.context, parserRoot)).outcome,
    ).toBe("permitted");
    symlinkSync(f.outside, join(f.workspace, "-"));
    expect((await classifyBash("ls -- -", f.context, parserRoot)).outcome).toBe("forbidden");
  });

  it("supports scoped Unicode/space/leading-dash filenames without interpreting path data as shell", async () => {
    const f = fixture();
    mkdirSync(join(f.workspace, "unicode λ dir"));
    writeFileSync(join(f.workspace, "unicode λ dir/--odd;name"), "fixture");
    writeFileSync(join(f.workspace, "-input"), "fixture");
    expect(
      (await classifyBash("head -n 1 'unicode λ dir/--odd;name'", f.context, parserRoot)).outcome,
    ).toBe("permitted");
    expect((await classifyBash("head -n 1 -- '-input'", f.context, parserRoot)).outcome).toBe(
      "permitted",
    );
  });

  it("tracks successful physical cd only through && and rejects CDPATH ambiguity", async () => {
    const f = fixture();
    expect((await classifyBash("cd -P dir && head ../file", f.context, parserRoot)).outcome).toBe(
      "permitted",
    );
    expect(
      (await classifyBash("cd -P dir && ls ../../outside", f.context, parserRoot)).outcome,
    ).toBe("forbidden");
    f.context.env.CDPATH = f.outside;
    expect((await classifyBash("cd -P dir && pwd", f.context, parserRoot)).outcome).toBe("unknown");
  });

  it("requires executable identity and Git configuration audit independently of paths", async () => {
    const f = fixture();
    f.context.trustedExecutable = () => false;
    expect((await classifyBash("ls .", f.context, parserRoot)).reasonCode).toBe(
      "executable-untrusted",
    );
    f.context.trustedExecutable = () => true;
    expect(
      (await classifyBash("git -C dir -C .. status --short", f.context, parserRoot)).reasonCode,
    ).toBe("git-config-unresolved");
    f.context.gitConfigAudited = true;
    expect(
      (await classifyBash("git -C dir -C .. status --short", f.context, parserRoot)).outcome,
    ).toBe("permitted");
    expect(
      (await classifyBash("git -C dir -C ../../outside diff", f.context, parserRoot)).outcome,
    ).toBe("forbidden");
    f.context.env.GIT_EXTERNAL_DIFF = "not-executed";
    expect((await classifyBash("git status", f.context, parserRoot)).outcome).toBe("unknown");
  });

  it("does not use basename or skip unsafe PATH entries", () => {
    const f = fixture();
    const shadow = join(f.workspace, "ls");
    writeFileSync(shadow, "inert, never executed", { mode: 0o700 });
    expect(trustedSystemExecutable("ls", f.workspace, { PATH: `${f.workspace}:/bin` })).toBe(false);
    expect(trustedSystemExecutable("ls", f.workspace, { PATH: ":/bin" })).toBe(false);
    expect(trustedSystemExecutable(shadow, f.workspace, { PATH: "/bin" })).toBe(false);
    expect(trustedSystemExecutable("/bin/ls", f.workspace, { PATH: "/bin" })).toBe(true);
  });

  it("fails closed on parser/config loading, errors, depth and input limits", async () => {
    const f = fixture();
    for (const [command, root, reasonCode] of [
      ["pwd", undefined, "parser-unavailable"],
      ["pwd", f.workspace, "parser-unavailable"],
      ["'unterminated", parserRoot, "parse-error"],
      ["x".repeat(65537), parserRoot, "input-limit"],
      ["(".repeat(100) + "pwd" + ")".repeat(100), parserRoot, "tree-limit"],
    ] as const) {
      expect(await classifyBash(command, f.context, root)).toMatchObject({
        outcome: "unknown",
        reasonCode,
      });
    }
    expect(await parseShell("", parserRoot)).toEqual({
      outcome: "unknown",
      reasonCode: "empty-command",
    });
    expect(await parseShell("pwd;".repeat(3000), parserRoot)).toEqual({
      outcome: "unknown",
      reasonCode: "tree-limit",
    });
    const incompatible = join(f.workspace, "incompatible");
    mkdirSync(join(incompatible, "web-tree-sitter"), { recursive: true });
    writeFileSync(join(incompatible, "web-tree-sitter/package.json"), '{"version":"0.0.0"}');
    expect(await parseShell("pwd", incompatible)).toEqual({
      outcome: "unknown",
      reasonCode: "parser-unavailable",
    });
    expect(await classifyBash('ls "$UNRECORDED"', f.context, parserRoot)).toMatchObject({
      outcome: "unknown",
      reasonCode: "literal-binding-unresolved",
      syntaxSupported: true,
      contextCompleteness: "partial",
    });
    expect(await classifyBash("pwd -P", undefined, parserRoot)).toMatchObject({
      outcome: "unknown",
      contextCompleteness: "missing",
      syntaxSupported: true,
    });
  });
});

it("cancels a valid parse when progress exceeds the parser budget", async () => {
  const command = "pwd -P; ".repeat(128);
  expect(await withParserClock(() => parseShell(command, parserRoot))).toMatchObject({
    outcome: "parsed",
  });

  let ticks = 0;
  const result = await withParserClock(
    () => parseShell(command, parserRoot),
    () => ticks++ * 26,
  );
  expect(ticks).toBeGreaterThan(1);
  expect(result).toEqual({ outcome: "unknown", reasonCode: "parser-limit" });
});

describe("canonical path observations", () => {
  it("handles aliases, sibling prefixes, symlink/parent semantics and new outputs", () => {
    const f = fixture();
    expect(f.observe("source-alias", f.workspace, "cwd")).toBe("permitted");
    expect(f.observe("escape/../outside/secret", f.workspace, "read")).toBe("forbidden");
    expect(f.observe("escape/new/output", f.workspace, "write")).toBe("forbidden");
    expect(f.observe("new/subdir/output", f.workspace, "write")).toBe("permitted");
    expect(f.observe("new/../output", f.workspace, "write")).toBe("unknown");
    expect(f.observe(`${f.workspace}-other`, f.workspace, "read")).toBe("forbidden");
    expect(f.observe(join(f.arena, "repos"), f.workspace, "traverse")).toBe("forbidden");
    expect(f.observe(join(f.arena, "trees/pivan"), f.workspace, "traverse")).toBe("forbidden");
    expect(f.observe(join(f.arena, "skills"), f.workspace, "read")).toBe("permitted");
    expect(f.observe(join(f.arena, "skills/new"), f.workspace, "write")).toBe("forbidden");
  });

  it("never promotes broad or redirected allowed roots into filesystem authority", () => {
    const f = fixture();
    for (const root of ["/", "/Users", "/home", "/Library", "/Users/synthetic/Library/Messages"]) {
      expect(
        canonicalObserver({ workspaceRoot: root })(`${root}/not-opened`, f.workspace, "read"),
      ).toBe("forbidden");
    }
    expect(
      canonicalObserver({ workspaceRoot: f.workspace, repositoriesRoot: "/" })(
        join(f.outside, "secret"),
        f.workspace,
        "read",
      ),
    ).toBe("forbidden");
    const fakeHome = join(f.arena, "fake-home");
    mkdirSync(fakeHome);
    const alias = join(f.workspace, "root-alias");
    symlinkSync(fakeHome, alias);
    expect(
      canonicalObserver({ workspaceRoot: alias, home: fakeHome })(
        `${alias}/not-opened`,
        f.workspace,
        "write",
      ),
    ).toBe("forbidden");
    expect(
      canonicalObserver({ workspaceRoot: join(f.arena, "missing-root") })(
        join(f.arena, "missing-root/file"),
        f.workspace,
        "write",
      ),
    ).toBe("unknown");
  });

  it("keeps broken links, loops, missing reads and replacement errors unresolved", () => {
    const f = fixture();
    symlinkSync(join(f.workspace, "missing"), join(f.workspace, "broken"));
    symlinkSync("loop", join(f.workspace, "loop"));
    expect(f.observe("broken/out", f.workspace, "write")).toBe("unknown");
    expect(f.observe("loop", f.workspace, "read")).toBe("unknown");
    expect(f.observe("missing", f.workspace, "read")).toBe("unknown");
  });
});
