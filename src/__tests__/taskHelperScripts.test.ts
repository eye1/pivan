import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const worktreeScript = resolve(repoRoot, "scripts/task_worktree.sh");
const genericWorktreeScript = resolve(
  repoRoot,
  "tools/pivan-harness/runtime/agent/rh-task-worktree.sh",
);
const smokeAssetsScript = resolve(repoRoot, "scripts/pr_smoke_assets.sh");
const smokeAssetsRetentionScript = resolve(repoRoot, "scripts/pr_smoke_assets_retention.py");

const pivanRootEnvKeys = [
  "PIVAN_WORKSPACE_ROOT",
  "PIVAN_WORKTREE_ROOT",
  "PIVAN_REPOSITORIES_ROOT",
] as const;

function tempHarness(prefix: string) {
  return mkdtempSync(resolve(tmpdir(), prefix));
}

function isolatedFixtureEnv(overrides: NodeJS.ProcessEnv = {}) {
  const env = { ...process.env };
  for (const key of pivanRootEnvKeys) {
    delete env[key];
  }
  return { ...env, ...overrides };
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

function commitFixtureFile(
  repoPath: string,
  relativePath: string,
  content: string,
  isoDate: string,
) {
  const fullPath = resolve(repoPath, relativePath);
  mkdirSync(dirname(fullPath), { recursive: true });
  writeFileSync(fullPath, content);
  execFileSync("git", ["add", relativePath], { cwd: repoPath });
  execFileSync("git", ["commit", "-m", `add ${relativePath}`], {
    cwd: repoPath,
    env: { ...process.env, GIT_AUTHOR_DATE: isoDate, GIT_COMMITTER_DATE: isoDate },
  });
}

function worktreeCleanupFixture(prefix: string) {
  const harnessRoot = tempHarness(prefix);
  const primaryRepo = resolve(harnessRoot, "repos/pivan");
  const worktreeRoot = resolve(harnessRoot, "repos/_worktrees/pivan");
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
  return { harnessRoot, primaryRepo, worktreeRoot, registered, stale, preservedGit };
}

describe("Pivan task helper scripts", () => {
  it.each(["T001", "T0000", "T10000", "t0001", "T０００１", "T0001\n"])(
    "rejects noncanonical local evidence task ID %s before writing images",
    (id) => {
      const workspace = tempHarness("pivan-local-smoke-id-");
      const task = resolve(workspace, "epics/E9999-fixture/T0999-fixture");
      mkdirSync(task, { recursive: true });
      writeFileSync(resolve(task, "checklist.md"), "task");
      const result = spawnSync(
        "/bin/bash",
        [
          smokeAssetsScript,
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
          env: { ...process.env, PIVAN_WORKSPACE_ROOT: workspace, PIVAN_TASK_PATH: task },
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
      { encoding: "utf8", env: isolatedFixtureEnv({ HOME: homeRoot }) },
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
      { encoding: "utf8", env: isolatedFixtureEnv({ HOME: homeRoot }) },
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
    const first = spawnSync("/bin/bash", args, { encoding: "utf8" });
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

    const second = spawnSync("/bin/bash", args, { encoding: "utf8" });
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
        { encoding: "utf8" },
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
      { encoding: "utf8", env: isolatedFixtureEnv() },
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
      { encoding: "utf8", env: isolatedFixtureEnv() },
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("tracked-unclassified=1");
    expect(readFileSync(resolve(primaryRepo, "README.md"), "utf8")).toBe("human source change\n");
    expect(existsSync(resolve(harnessRoot, "worktrees"))).toBe(false);
  });

  it("lists stale leftover worktree directories without deleting preserved worktrees", () => {
    const { harnessRoot, primaryRepo, worktreeRoot, registered, stale, preservedGit } =
      worktreeCleanupFixture("pivan-leftover-list-");

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--list-leftovers",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--worktree-root",
        worktreeRoot,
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

  it("deletes only eligible stale leftover worktree directories", () => {
    const { harnessRoot, primaryRepo, worktreeRoot, registered, stale, preservedGit } =
      worktreeCleanupFixture("pivan-leftover-delete-");

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--delete-leftovers",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--worktree-root",
        worktreeRoot,
      ],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("DELETE leftover: e0007-t0002-stale-leftover");
    expect(result.stdout).toContain("SUMMARY preserved=2 leftovers=1 deleted=1 skipped=0");
    expect(existsSync(registered)).toBe(true);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(preservedGit)).toBe(true);
  });

  it("refuses leftover deletion when an ambiguous child is present", () => {
    const { harnessRoot, primaryRepo, worktreeRoot, stale } = worktreeCleanupFixture(
      "pivan-leftover-ambiguous-",
    );
    const outsideTarget = resolve(harnessRoot, "outside-target");
    mkdirSync(outsideTarget, { recursive: true });
    symlinkSync(outsideTarget, resolve(worktreeRoot, "e0007-t0004-ambiguous-symlink"));

    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--delete-leftovers",
        "--harness-root",
        harnessRoot,
        "--repo-path",
        primaryRepo,
        "--worktree-root",
        worktreeRoot,
      ],
      { encoding: "utf8" },
    );

    expect(result.status).not.toBe(0);
    expect(result.stdout).toContain("SKIP ambiguous-symlink: e0007-t0004-ambiguous-symlink");
    expect(result.stderr).toContain(
      "ambiguous worktree-root children were found; refusing deletion",
    );
    expect(existsSync(stale)).toBe(true);
  });

  it("dry-runs PR asset retention without deleting expired assets", () => {
    const repoPath = tempHarness("pivan-pr-assets-retention-dry-run-");
    initGitRepo(repoPath);
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0100/01-old.png",
      "old asset\n",
      "2026-07-01T00:00:00Z",
    );
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0101/01-new.png",
      "new asset\n",
      "2026-08-01T00:00:00Z",
    );

    const result = spawnSync(
      "python3",
      [smokeAssetsRetentionScript, "--days", "30", "--as-of", "2026-08-10T00:00:00Z"],
      { cwd: repoPath, encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Mode: dry-run");
    expect(result.stdout).toContain("Tracked assets considered: 2");
    expect(result.stdout).toContain("Expired assets: 1");
    expect(result.stdout).toContain(".github/pr-assets/T0100/01-old.png");
    expect(result.stdout).not.toContain(".github/pr-assets/T0101/01-new.png");
    expect(existsSync(resolve(repoPath, ".github/pr-assets/T0100/01-old.png"))).toBe(true);
    expect(existsSync(resolve(repoPath, ".github/pr-assets/T0101/01-new.png"))).toBe(true);
  });

  it("executes PR asset retention while preserving newer and unrelated files", () => {
    const repoPath = tempHarness("pivan-pr-assets-retention-execute-");
    initGitRepo(repoPath);
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0100/01-old.png",
      "old asset\n",
      "2026-07-01T00:00:00Z",
    );
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0101/01-new.png",
      "new asset\n",
      "2026-08-01T00:00:00Z",
    );
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0102/01-old-with-local-note.png",
      "old asset with local note\n",
      "2026-07-01T00:00:00Z",
    );
    commitFixtureFile(
      repoPath,
      "tmp/screenshots/old-local-smoke.png",
      "not a PR asset\n",
      "2026-07-01T00:00:00Z",
    );
    writeFileSync(resolve(repoPath, ".github/pr-assets/T0102/local-note.txt"), "untracked note\n");
    const subdir = resolve(repoPath, "docs");
    mkdirSync(subdir, { recursive: true });

    const result = spawnSync(
      "python3",
      [smokeAssetsRetentionScript, "--days", "30", "--as-of", "2026-08-10T00:00:00Z", "--execute"],
      { cwd: subdir, encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Mode: execute");
    expect(result.stdout).toContain("Expired assets: 2");
    expect(result.stdout).toContain("Removed assets: 2");
    expect(existsSync(resolve(repoPath, ".github/pr-assets/T0100/01-old.png"))).toBe(false);
    expect(existsSync(resolve(repoPath, ".github/pr-assets/T0100"))).toBe(false);
    expect(existsSync(resolve(repoPath, ".github/pr-assets/T0101/01-new.png"))).toBe(true);
    expect(
      existsSync(resolve(repoPath, ".github/pr-assets/T0102/01-old-with-local-note.png")),
    ).toBe(false);
    expect(existsSync(resolve(repoPath, ".github/pr-assets/T0102/local-note.txt"))).toBe(true);
    expect(existsSync(resolve(repoPath, "tmp/screenshots/old-local-smoke.png"))).toBe(true);
    const status = execFileSync("git", ["status", "--short"], { cwd: repoPath, encoding: "utf8" });
    expect(status).toContain("D  .github/pr-assets/T0100/01-old.png");
    expect(status).toContain("D  .github/pr-assets/T0102/01-old-with-local-note.png");
    expect(status).not.toContain("tmp/screenshots/old-local-smoke.png");
  });

  it("uses a strict PR asset retention cutoff and rejects invalid input", () => {
    const repoPath = tempHarness("pivan-pr-assets-retention-cutoff-");
    initGitRepo(repoPath);
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0100/01-before-cutoff.png",
      "before cutoff\n",
      "2026-07-10T23:59:59Z",
    );
    commitFixtureFile(
      repoPath,
      ".github/pr-assets/T0100/02-at-cutoff.png",
      "at cutoff\n",
      "2026-07-11T00:00:00Z",
    );

    const dryRun = spawnSync(
      "python3",
      [smokeAssetsRetentionScript, "--cutoff-date", "2026-07-11T00:00:00Z"],
      { cwd: repoPath, encoding: "utf8" },
    );
    const invalid = spawnSync("python3", [smokeAssetsRetentionScript, "--days", "0"], {
      cwd: repoPath,
      encoding: "utf8",
    });

    expect(dryRun.status).toBe(0);
    expect(dryRun.stdout).toContain("Expired assets: 1");
    expect(dryRun.stdout).toContain(".github/pr-assets/T0100/01-before-cutoff.png");
    expect(dryRun.stdout).not.toContain(".github/pr-assets/T0100/02-at-cutoff.png");
    expect(invalid.status).not.toBe(0);
    expect(invalid.stderr).toContain("--days must be greater than zero");
  });

  it("retains inspected screenshots locally without Git asset publication", () => {
    const repoPath = tempHarness("pivan-smoke-assets-");
    initGitRepo(repoPath);
    const workspace = tempHarness("pivan-smoke-workspace-");
    const task = resolve(workspace, "epics/E9999-fixture/T0256-fixture");
    mkdirSync(task, { recursive: true });
    writeFileSync(resolve(task, "checklist.md"), "task");
    const screenshotPath = resolve(repoPath, "General Icon Smoke.PNG");
    writeFileSync(screenshotPath, Buffer.from("89504e470d0a1a0a00", "hex"));
    const result = spawnSync(
      "/bin/bash",
      [
        smokeAssetsScript,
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
        env: { ...process.env, PIVAN_WORKSPACE_ROOT: workspace, PIVAN_TASK_PATH: task },
      },
    );
    expect(result.status, result.stderr).toBe(0);
    const line = result.stdout
      .split("\n")
      .find((value) => value.startsWith("Local smoke evidence: "));
    expect(line).toBeTruthy();
    const record = JSON.parse(line!.slice("Local smoke evidence: ".length));
    expect(record.screenshot).toMatch(/^tmp\/E9999\/T0256\/evidence\/screenshots\/.*\.png$/);
    expect(existsSync(resolve(workspace, record.screenshot))).toBe(true);
    expect(record.analysis).toContain("navigation controls");
    expect(result.stdout).toContain("not remotely viewable");
    expect(existsSync(resolve(repoPath, ".github/pr-assets"))).toBe(false);
  });
});
