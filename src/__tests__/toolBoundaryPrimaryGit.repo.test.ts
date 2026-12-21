import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import guard from "../piExtensions/pivanToolBoundaryGuard";
import { decideBaselineBash } from "../piExtensions/toolBoundaryBaseline";
import { pinShellParserClock } from "./factories/shellParserClock";

const parserRoot = resolve("node_modules");
let root: string;
let home: string;
let workspace: string;
let repositoriesRoot: string;
let worktreeRoot: string;
let primary: string;
let taskTree: string;
let alias: string;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "pivan-primary-git-"));
  home = join(root, "home");
  workspace = join(root, "workspace");
  repositoriesRoot = join(root, "repo fixtures");
  worktreeRoot = join(repositoriesRoot, "task worktrees");
  primary = join(repositoriesRoot, "fixture");
  taskTree = join(worktreeRoot, "fixture", "task-branch");
  alias = join(workspace, "repo alias");
  for (const dir of [home, workspace, primary, worktreeRoot]) mkdirSync(dir, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("/usr/bin/git", ["-C", primary, ...args], {
      env: { PATH: "/usr/bin:/bin", HOME: home, GIT_CONFIG_NOSYSTEM: "1" },
    });
  git("init", "-qb", "main");
  git(
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-qm",
    "Initial",
    "--allow-empty",
  );
  git("worktree", "add", "-qb", "task-branch", taskTree);
  symlinkSync(primary, alias);
});
afterAll(() => rmSync(root, { force: true, recursive: true }));
beforeEach(pinShellParserClock);
afterEach(() => vi.unstubAllEnvs());

const check = (command: string, cwd: string) =>
  decideBaselineBash(command, { cwd, home, repositoriesRoot, worktreeRoot }, parserRoot);
const refusal = { action: "block", reasonCode: "primary-checkout-move", matchedRoot: "fixture" };

it.each([
  "checkout",
  "switch",
  "reset",
  "rebase",
  "merge",
  "pull",
  "cherry-pick",
  "revert",
  "am",
  "bisect",
  "stash",
  "restore",
  "clean",
])("refuses git %s in the primary but allows it in a worktree", async (command) => {
  expect(await check(`git ${command}`, primary)).toMatchObject(refusal);
  expect(await check(`git ${command}`, taskTree)).toEqual({ action: "allow" });
});

it("finds the primary through cwd, ordered -C, explicit Git paths and nested shell syntax", async () => {
  for (const command of [
    `git -C '${primary}' -c fixture.setting=data --no-pager checkout origin/main`,
    `git -C .. -C 'repo fixtures' -C fixture -C '' -P switch main`,
    `git --git-dir='${primary}/.git' checkout -- file`,
    `git --git-dir '${primary}/.git' -C '${workspace}' restore file`,
    `git -C '${repositoriesRoot}' --work-tree fixture reset`,
    `git --work-tree='${primary}' stash`,
    `git -C '${primary}' --git-dir=.git/missing/suffix checkout origin/main`,
    `cd '${primary}' && git checkout origin/main`,
    `cd -P '${primary}/.git' && git clean`,
    `bash -c "cd '${alias}' && git switch main"`,
    `git -C '${alias}' checkout origin/main`,
  ]) {
    expect(await check(command, workspace), command).toMatchObject({
      ...refusal,
      reason: expect.stringMatching(/show .+ls-tree .+grep .+\n.+task-source-setup/),
    });
  }
});

it("retains read/ref operations and allows unrelated, worktree and unresolved targets", async () => {
  for (const command of [
    "show origin/main:README.md",
    "log",
    "diff",
    "ls-tree",
    "grep",
    "status",
    "fetch",
    "worktree list",
    "branch",
  ])
    expect(await check(`git ${command}`, primary)).toEqual({ action: "allow" });
  for (const [command, cwd] of [
    ["git checkout origin/main", workspace],
    [`git -C '${taskTree}' checkout origin/main`, primary],
    [`git --work-tree='${taskTree}' restore file`, primary],
    ['git -C "$UNKNOWN" switch main', primary],
    ['cd "$UNKNOWN" && git switch main', primary],
    ['cd "$UNKNOWN" && bash -c "git switch main"', primary],
  ]) {
    expect(await check(command, cwd), command).toEqual({ action: "allow" });
  }
});

it("uses the same baseline denial in shadow and strict; checks the actual spawn cwd", async () => {
  const config = join(root, "guard-config.json");
  vi.stubEnv("HOME", home);
  vi.stubEnv("PIVAN_WORKSPACE_ROOT", workspace);
  vi.stubEnv("PIVAN_REPOSITORIES_ROOT", repositoriesRoot);
  vi.stubEnv("PIVAN_WORKTREE_ROOT", worktreeRoot);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_PARSER_ROOT", parserRoot);
  vi.stubEnv("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", config);
  type Handler = Parameters<Parameters<typeof guard>[0]["on"]>[1];
  let hook!: Handler;
  const entries: unknown[] = [];
  const beforeSpawn = guard(
    {
      on: (event, handler) => {
        if (event === "tool_call") hook = handler;
      },
      appendEntry: (_type, data) => entries.push(data),
    },
    true,
  );
  const command = "git checkout origin/main";
  const evaluate = (cwd: string) => hook({ toolName: "bash", input: { command } }, { cwd });
  const spawn = () =>
    beforeSpawn(
      { command, cwd: primary, env: { PATH: "/usr/bin:/bin" } },
      { shellPath: "/bin/bash", userCommand: command },
    );
  for (const mode of ["baseline", "shadow", "strict"]) {
    writeFileSync(config, JSON.stringify({ schemaVersion: 1, mode, enabled: true }));
    expect(await evaluate(workspace)).toBeUndefined();
    expect(await evaluate(primary)).toMatchObject({
      block: true,
      reason: expect.stringContaining("primary-checkout-move"),
    });
    await expect(spawn()).rejects.toThrow("primary-checkout-move");
  }
  expect(entries).toMatchObject([{ counts: { "block:unknown:primary-checkout-move": 1 } }]);
  writeFileSync(config, JSON.stringify({ schemaVersion: 1, mode: "strict", enabled: false }));
  expect(await evaluate(primary)).toBeUndefined();
  await expect(spawn()).resolves.toBeUndefined();
});
