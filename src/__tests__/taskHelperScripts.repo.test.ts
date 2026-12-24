import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync, spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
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
  return { ...env, ...overrides };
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
