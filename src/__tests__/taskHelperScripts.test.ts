import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const worktreeScript = resolve(repoRoot, "tools/pivan-harness/runtime/agent/rh-task-worktree.sh");
const genericWorktreeScript = worktreeScript;
const harnessCli = resolve(repoRoot, "tools/pivan-harness/cli.py");

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempHarness(prefix: string) {
  const dir = mkdtempSync(resolve(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isolatedFixtureEnv(overrides: NodeJS.ProcessEnv = {}) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.startsWith("PIVAN_") && key !== "PIVAN_HARNESS_PYTHON") delete env[key];
  }
  delete env.BASH_ENV;
  delete env.ENV;
  return { ...env, PIVAN_TASK_WORKTREE_DEFAULT_PREFIX: "e0007-", ...overrides };
}

function validWorkspace(prefix: string) {
  const workspace = realpathSync(tempHarness(prefix));
  writeFileSync(resolve(workspace, "AGENTS.md"), "# rules\n");
  writeFileSync(resolve(workspace, "README.md"), "# workspace\n");
  mkdirSync(resolve(workspace, "epics"));
  return workspace;
}

function initGitRepo(repoPath: string) {
  mkdirSync(repoPath, { recursive: true });
  execFileSync("git", ["init", "-b", "main"], { cwd: repoPath });
  execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: repoPath });
  execFileSync("git", ["config", "user.name", "Pivan Test"], { cwd: repoPath });
  writeFileSync(resolve(repoPath, "README.md"), "# fixture\n");
  execFileSync("git", ["add", "README.md"], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", "fixture"], { cwd: repoPath });
}

function worktreeCleanupFixture(prefix: string) {
  const harnessRoot = tempHarness(prefix);
  const primaryRepo = resolve(harnessRoot, "repos/pivan");
  const appRoot = resolve(harnessRoot, "app-worktrees");
  const worktreeRoot = resolve(appRoot, "pivan");
  const registered = resolve(worktreeRoot, "e0007-t0001-active-worktree");
  const stale = resolve(worktreeRoot, "e0007-t0002-stale-leftover");
  const preservedGit = resolve(worktreeRoot, "e0007-t0003-preserve-git-dir");
  initGitRepo(primaryRepo);
  mkdirSync(worktreeRoot, { recursive: true });
  execFileSync("git", ["worktree", "add", "-b", "e0007-t0001-active-worktree", registered], {
    cwd: primaryRepo,
  });
  mkdirSync(resolve(stale, ".vite"), { recursive: true });
  mkdirSync(preservedGit, { recursive: true });
  writeFileSync(resolve(preservedGit, ".git"), "gitdir: /tmp/not-a-real-worktree\n");
  return { harnessRoot, primaryRepo, appRoot, worktreeRoot, registered, stale, preservedGit };
}

describe("Pivan task helper scripts", () => {
  it.each(["T001", "T0000", "T10000", "t0001", "T０００１", "T0001\n"])(
    "rejects noncanonical local evidence task ID %s before writing images",
    (id) => {
      const workspace = validWorkspace("pivan-local-smoke-id-");
      const task = resolve(workspace, "epics/E9999-fixture/T0999-fixture");
      mkdirSync(task, { recursive: true });
      writeFileSync(resolve(task, "checklist.md"), "task");
      const result = spawnSync(
        "python3",
        [
          harnessCli,
          "smoke-evidence",
          "--source-worktree",
          repoRoot,
          "--task",
          id,
          "--label",
          "Fixture",
          "--analysis",
          "Inspected fixture",
          "--screenshot",
          "missing.png",
        ],
        {
          cwd: repoRoot,
          encoding: "utf8",
          env: isolatedFixtureEnv({ PIVAN_WORKSPACE_ROOT: workspace, PIVAN_TASK_PATH: task }),
        },
      );
      expect(result.status).toBe(1);
      expect(result.stderr).toContain("task ID/context mismatch");
    },
  );
  it("dry-runs an absolute app-support worktree outside the primary source repo", () => {
    const harnessRoot = tempHarness("pivan-task-worktree-");
    const homeRoot = tempHarness("pivan-task-home With Spaces-");
    const primaryRepo = resolve(harnessRoot, "repos/pivan");
    initGitRepo(primaryRepo);
    const appRoot = resolve(homeRoot, "Library/Application Support/com.pivan.app/worktrees");
    const appWorktreeRoot = resolve(appRoot, "pivan");
    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--repo",
        "pivan",
        "--dry-run",
        "--task",
        "T0228-pivan-worktree-pr-helpers",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--root",
        appRoot,
      ],
      { cwd: tmpdir(), encoding: "utf8", env: isolatedFixtureEnv({ HOME: homeRoot }) },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Feature branch: e0007-t0228-pivan-worktree-pr-helpers");
    expect(result.stdout).toContain(`${appWorktreeRoot}/e0007-t0228-pivan-worktree-pr-helpers`);
    expect(result.stdout).toContain("Would ensure Spotlight marker:");
    expect(result.stdout).toContain(".metadata_never_index");
    expect(result.stdout).toContain("git -C");
    expect(result.stdout).toContain("worktree add -b e0007-t0228-pivan-worktree-pr-helpers");
    expect(result.stdout).not.toContain("repos/pivan/repos/_worktrees");
  });

  it("creates metadata_never_index markers when allocating a default app-support worktree", () => {
    const harnessRoot = tempHarness("pivan-task-marker-harness-");
    const homeRoot = tempHarness("pivan-task-marker-home With Spaces-");
    const primaryRepo = resolve(harnessRoot, "repos/pivan");
    initGitRepo(primaryRepo);

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--repo",
        "pivan",
        "--task",
        "T0531-spotlight-safe-app-support-worktrees",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--root",
        resolve(homeRoot, "Library/Application Support/com.pivan.app/worktrees"),
        "--base",
        "main",
        "--no-fetch",
      ],
      { cwd: tmpdir(), encoding: "utf8", env: isolatedFixtureEnv({ HOME: homeRoot }) },
    );

    const appRoot = resolve(homeRoot, "Library/Application Support/com.pivan.app/worktrees");
    const repoRoot = resolve(appRoot, "pivan");
    expect(result.status, result.stderr).toBe(0);
    expect(existsSync(resolve(appRoot, ".metadata_never_index"))).toBe(true);
    expect(existsSync(resolve(repoRoot, ".metadata_never_index"))).toBe(true);
    expect(result.stdout).toContain(`${repoRoot}/e0007-t0531-spotlight-safe-app-support-worktrees`);
  });

  it("honors an explicit fixture-owned worktree root override", () => {
    const harnessRoot = tempHarness("pivan-task-env-override-harness-");
    const homeRoot = tempHarness("pivan-task-env-override-home-");
    const envWorktreeRoot = resolve(tempHarness("pivan-task-env-override-root-"), "worktrees");
    const primaryRepo = resolve(harnessRoot, "repos/pivan");
    initGitRepo(primaryRepo);

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--repo",
        "pivan",
        "--dry-run",
        "--task",
        "T0690-fixture-root-override",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--root",
        envWorktreeRoot,
        "--base",
        "main",
        "--no-fetch",
      ],
      {
        encoding: "utf8",
        env: isolatedFixtureEnv({ HOME: homeRoot, PIVAN_WORKTREE_ROOT: envWorktreeRoot }),
      },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`${envWorktreeRoot}/pivan/e0007-t0690-fixture-root-override`);
    expect(result.stdout).not.toContain(
      `${homeRoot}/Library/Application Support/com.pivan.app/worktrees`,
    );
  });

  it("creates generic repository worktrees under a global override with marker-first ordering", () => {
    const harnessRoot = tempHarness("pivan-generic-worktree-harness-");
    const appRoot = resolve(tempHarness("pivan-generic-root With Spaces-"), "canonical root");
    const primaryRepo = resolve(harnessRoot, "repos/km-payment");
    mkdirSync(resolve(harnessRoot, "epics"), { recursive: true });
    writeFileSync(resolve(harnessRoot, "AGENTS.md"), "# fixture\n");
    writeFileSync(resolve(harnessRoot, "README.md"), "# fixture\n");
    initGitRepo(primaryRepo);

    const args = [
      genericWorktreeScript,
      "--repo",
      "km-payment",
      "--branch",
      "task/T0001-path",
      "--repo-path",
      primaryRepo,
      "--harness-root",
      harnessRoot,
      "--root",
      appRoot,
      "--base",
      "main",
      "--no-fetch",
    ];
    const first = spawnSync("/bin/bash", args, {
      cwd: tmpdir(),
      encoding: "utf8",
      env: isolatedFixtureEnv(),
    });
    expect(first.status).toBe(0);
    const repoParent = resolve(appRoot, "km-payment");
    const children = readdirSync(repoParent).filter((name) => name !== ".metadata_never_index");
    expect(children).toHaveLength(1);
    expect(children[0]).toMatch(/^task-t0001-path-[a-f0-9]{8}$/);
    const worktreePath = resolve(repoParent, children[0]);
    expect(existsSync(resolve(appRoot, ".metadata_never_index"))).toBe(true);
    expect(existsSync(resolve(repoParent, ".metadata_never_index"))).toBe(true);
    expect(statSync(resolve(appRoot, ".metadata_never_index")).mtimeMs).toBeLessThanOrEqual(
      statSync(resolve(worktreePath, "README.md")).mtimeMs,
    );

    const second = spawnSync("/bin/bash", args, {
      cwd: tmpdir(),
      encoding: "utf8",
      env: isolatedFixtureEnv(),
    });
    expect(second.status).toBe(0);
    expect(second.stdout).toContain("Reusing existing worktree");
    expect(readdirSync(repoParent).filter((name) => name !== ".metadata_never_index")).toEqual(
      children,
    );
  }, 10_000);

  it("normalizes colliding branch spellings to distinct deterministic paths", () => {
    const harnessRoot = tempHarness("pivan-collision-harness-");
    const primaryRepo = resolve(harnessRoot, "repos/km-payment");
    initGitRepo(primaryRepo);
    const run = (branch: string) =>
      spawnSync(
        "/bin/bash",
        [
          genericWorktreeScript,
          "--dry-run",
          "--repo",
          "km-payment",
          "--repo-path",
          primaryRepo,
          "--branch",
          branch,
          "--harness-root",
          harnessRoot,
        ],
        { cwd: tmpdir(), encoding: "utf8", env: isolatedFixtureEnv() },
      );
    const slash = run("feature/a");
    const dash = run("feature-a");
    expect(slash.status).toBe(0);
    expect(dash.status).toBe(0);
    const slashPath = slash.stdout.match(/Worktree path: (.+)/)?.[1];
    const dashPath = dash.stdout.match(/Worktree path: (.+)/)?.[1];
    expect(slashPath).toMatch(/feature-a-[a-f0-9]{8}$/);
    expect(dashPath).toMatch(/feature-a$/);
    expect(slashPath).not.toBe(dashPath);
    expect(slash.stdout).not.toContain("repos/_worktrees");
  });

  it("preserves unrelated untracked primary bytes while creating a committed-base worktree", () => {
    const harnessRoot = tempHarness("pivan-task-worktree-dirty-");
    const primaryRepo = resolve(harnessRoot, "repos/pivan");
    mkdirSync(primaryRepo, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: primaryRepo });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: primaryRepo });
    execFileSync("git", ["config", "user.name", "Pivan Test"], { cwd: primaryRepo });
    writeFileSync(resolve(primaryRepo, "README.md"), "# fixture\n");
    execFileSync("git", ["add", "README.md"], { cwd: primaryRepo });
    execFileSync("git", ["commit", "-m", "fixture"], { cwd: primaryRepo });
    writeFileSync(resolve(primaryRepo, "dirty.txt"), "dirty\n");

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--repo",
        "pivan",
        "--task",
        "T0001-dirty",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--root",
        resolve(harnessRoot, "worktrees"),
        "--base",
        "main",
        "--no-fetch",
      ],
      { cwd: tmpdir(), encoding: "utf8", env: isolatedFixtureEnv() },
    );

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("untracked=1");
    expect(readFileSync(resolve(primaryRepo, "dirty.txt"), "utf8")).toBe("dirty\n");
    const feature = resolve(harnessRoot, "worktrees/pivan/e0007-t0001-dirty");
    expect(existsSync(resolve(feature, "dirty.txt"))).toBe(false);
    expect(execFileSync("git", ["rev-parse", "HEAD"], { cwd: feature })).toEqual(
      execFileSync("git", ["rev-parse", "HEAD"], { cwd: primaryRepo }),
    );
  });

  it("retains a distinct tracked-primary refusal without allocating a feature branch", () => {
    const harnessRoot = tempHarness("pivan-task-tracked-dirt-");
    const primaryRepo = resolve(harnessRoot, "repos/pivan");
    initGitRepo(primaryRepo);
    writeFileSync(resolve(primaryRepo, "README.md"), "human source change\n");
    const result = spawnSync(
      "/bin/bash",
      [
        worktreeScript,
        "--repo",
        "pivan",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--branch",
        "t1354-refuse",
        "--root",
        resolve(harnessRoot, "worktrees"),
        "--base",
        "main",
        "--no-fetch",
      ],
      { cwd: tmpdir(), encoding: "utf8", env: isolatedFixtureEnv() },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("tracked-unclassified=1");
    expect(readFileSync(resolve(primaryRepo, "README.md"), "utf8")).toBe("human source change\n");
    expect(existsSync(resolve(harnessRoot, "worktrees"))).toBe(false);
  });

  it("lists stale leftover worktree directories without deleting preserved worktrees", () => {
    const { harnessRoot, primaryRepo, appRoot, registered, stale, preservedGit } =
      worktreeCleanupFixture("pivan-leftover-list-");

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--repo",
        "pivan",
        "--list-leftovers",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--root",
        appRoot,
      ],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("PRESERVE registered: e0007-t0001-active-worktree");
    expect(result.stdout).toContain("LEFTOVER no-git: e0007-t0002-stale-leftover");
    expect(result.stdout).toContain("PRESERVE has-git: e0007-t0003-preserve-git-dir");
    expect(result.stdout).toContain("SUMMARY preserved=2 leftovers=1 deleted=0 skipped=0");
    expect(existsSync(registered)).toBe(true);
    expect(existsSync(stale)).toBe(true);
    expect(existsSync(preservedGit)).toBe(true);
  });

  it("retains inspected screenshots locally without Git asset publication", () => {
    const repoPath = tempHarness("pivan-smoke-assets-");
    initGitRepo(repoPath);
    const workspace = validWorkspace("pivan-smoke-workspace-");
    const task = resolve(workspace, "epics/E9999-fixture/T0256-fixture");
    mkdirSync(task, { recursive: true });
    writeFileSync(resolve(task, "checklist.md"), "task");
    const screenshotPath = resolve(repoPath, "General Icon Smoke.PNG");
    writeFileSync(screenshotPath, Buffer.from("89504e470d0a1a0a00", "hex"));
    const result = spawnSync(
      "python3",
      [
        harnessCli,
        "smoke-evidence",
        "--source-worktree",
        repoPath,
        "--task-path",
        task,
        "--task",
        "T0256",
        "--label",
        "General icon smoke",
        "--screenshot",
        "General Icon Smoke.PNG",
        "--analysis",
        "Inspected fixture UI with navigation controls.",
      ],
      {
        cwd: repoPath,
        encoding: "utf8",
        env: isolatedFixtureEnv({ PIVAN_WORKSPACE_ROOT: workspace, PIVAN_TASK_PATH: task }),
      },
    );
    expect(result.status, result.stderr).toBe(0);
    const line = result.stdout
      .split("\n")
      .find((value) => value.startsWith("Local smoke evidence: "));
    expect(line).toBeTruthy();
    const record = JSON.parse(line!.slice("Local smoke evidence: ".length));
    expect(record.screenshot).toMatch(
      /^scratch\.noindex\/E9999\/T0256\/evidence\/screenshots\/.*\.png$/,
    );
    expect(existsSync(resolve(workspace, record.screenshot))).toBe(true);
    expect(record.analysis).toContain("navigation controls");
    expect(result.stdout).toContain("not remotely viewable");
    expect(existsSync(resolve(repoPath, ".github/pr-assets"))).toBe(false);
  });
});
