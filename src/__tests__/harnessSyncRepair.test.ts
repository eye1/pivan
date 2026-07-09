import { describe, expect, it } from "vitest";
import { buildHarnessSyncRepairPrompt } from "../promptTemplates/harnessSyncRepairPrompt";
import type { GitRepoStatus } from "../types";

function harnessStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/workspace/km-repo-tasks",
    displayName: "km-repo-tasks",
    rootKind: "harness-control",
    rootKindLabel: "Harness control root",
    repoName: "km-repo-tasks",
    worktreeName: null,
    branch: "main",
    upstream: "origin/main",
    aheadBy: 1,
    behindBy: 2,
    files: [
      { path: "/workspace/km-repo-tasks/README.md", repoRelativePath: "README.md", status: "M" },
      {
        path: "/workspace/km-repo-tasks/epics/E0007/INDEX.md",
        repoRelativePath: "epics/E0007/INDEX.md",
        status: "M",
      },
      { path: "/workspace/km-repo-tasks/trace.md", repoRelativePath: "trace.md", status: "??" },
    ],
    ...overrides,
  };
}

describe("buildHarnessSyncRepairPrompt", () => {
  it("renders bounded harness diagnostics and safety instructions", () => {
    const prompt = buildHarnessSyncRepairPrompt({
      workspaceRoot: "/workspace/km-repo-tasks",
      statuses: [harnessStatus()],
      indicator: {
        visible: true,
        status: "split",
        label: "Git ⇅ 1/2",
        tooltip: "Harness checkout has 1 commit ahead and 2 commits behind (main ↔ origin/main).",
        ariaLabel: "Harness git divergence: 1 commit ahead and 2 commits behind origin/main.",
      },
      changedFileLimit: 2,
    });

    expect(prompt).toContain("Workspace root: /workspace/km-repo-tasks");
    expect(prompt).toContain("Harness repo/root: km-repo-tasks (/workspace/km-repo-tasks)");
    expect(prompt).toContain("Ahead by: 1");
    expect(prompt).toContain("Behind by: 2");
    expect(prompt).toContain("Toolbar indicator: Git ⇅ 1/2");
    expect(prompt).toContain("Changed files (3 total, showing 2)");
    expect(prompt).toContain("M README.md");
    expect(prompt).toContain("… 1 more changed file(s) omitted by the prompt cap");
    expect(prompt).not.toContain("trace.md");
    expect(prompt).toContain("re-check live git/workspace state before changing anything");
    expect(prompt).toContain("Do not modify reviewed deliverable repos under repos/**");
    expect(prompt).toContain("do not paste file contents, diffs, secrets, or unbounded logs");
  });

  it("marks unavailable diagnostics explicitly when harness status is missing", () => {
    const prompt = buildHarnessSyncRepairPrompt({
      workspaceRoot: null,
      statuses: null,
      indicator: { visible: false },
    });

    expect(prompt).toContain("Workspace root: unavailable");
    expect(prompt).toContain("Harness repo/root: unavailable (unavailable)");
    expect(prompt).toContain("Changed files: unavailable — harness repo status is not loaded");
    expect(prompt).toContain("Toolbar indicator: not visible or unavailable");
  });
});
