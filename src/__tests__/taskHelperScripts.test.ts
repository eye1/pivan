import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const worktreeScript = resolve(repoRoot, "scripts/task_worktree.sh");
const prScript = resolve(repoRoot, "scripts/task_pr.sh");

function tempHarness(prefix: string) {
  return mkdtempSync(resolve(tmpdir(), prefix));
}

describe("RepoHub GUI task helper scripts", () => {
  it("dry-runs an absolute canonical worktree outside the primary source repo", () => {
    const harnessRoot = tempHarness("repohub-task-worktree-");
    const result = spawnSync(
      "bash",
      [
        worktreeScript,
        "--dry-run",
        "--task",
        "T228-repohub-gui-worktree-pr-helpers",
        "--harness-root",
        harnessRoot,
      ],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Feature branch: e0007-t228-repohub-gui-worktree-pr-helpers");
    expect(result.stdout).toContain(
      `${harnessRoot}/repos/_worktrees/repohub-gui/e0007-t228-repohub-gui-worktree-pr-helpers`,
    );
    expect(result.stdout).toContain("git -C");
    expect(result.stdout).toContain("worktree add -b e0007-t228-repohub-gui-worktree-pr-helpers");
    expect(result.stdout).not.toContain("repos/repohub-gui/repos/_worktrees");
  });

  it("fails fast when the primary checkout is dirty", () => {
    const harnessRoot = tempHarness("repohub-task-worktree-dirty-");
    const primaryRepo = resolve(harnessRoot, "repos/repohub-gui");
    mkdirSync(primaryRepo, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: primaryRepo });
    execFileSync("git", ["config", "user.email", "test@example.invalid"], { cwd: primaryRepo });
    execFileSync("git", ["config", "user.name", "RepoHub Test"], { cwd: primaryRepo });
    writeFileSync(resolve(primaryRepo, "README.md"), "# fixture\n");
    execFileSync("git", ["add", "README.md"], { cwd: primaryRepo });
    execFileSync("git", ["commit", "-m", "fixture"], { cwd: primaryRepo });
    writeFileSync(resolve(primaryRepo, "dirty.txt"), "dirty\n");

    const result = spawnSync(
      "bash",
      [worktreeScript, "--check", "--task", "T001-dirty", "--harness-root", harnessRoot],
      { encoding: "utf8" },
    );

    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("primary checkout has uncommitted changes");
  });

  it("dry-runs PR creation without gh pr create --json and queries metadata after", () => {
    const result = spawnSync(
      "bash",
      [
        prScript,
        "--dry-run",
        "--head",
        "e0007-t228-repohub-gui-worktree-pr-helpers",
        "--title",
        "T228 — RepoHub GUI worktree and PR helpers",
        "--body",
        "RepoHub task PR",
      ],
      { encoding: "utf8" },
    );

    expect(result.status).toBe(0);
    const createLine = result.stdout.split("\n").find((line) => line.includes("gh pr create"));
    expect(createLine).toBeDefined();
    expect(createLine).not.toContain("--json");
    expect(result.stdout).toContain(
      "gh pr view 'e0007-t228-repohub-gui-worktree-pr-helpers' --json number,url,state,mergeStateStatus,headRefName,baseRefName,isDraft",
    );
  });
});
