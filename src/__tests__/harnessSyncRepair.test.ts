import { bundledPrompt } from "./fixtures/bundledPrompts";
import { describe, expect, it, vi } from "vitest";
import { buildWorkspaceHarnessSyncRepairPrompt } from "../features/session-launch/prompts/harnessSyncRepairPrompt";
import type { GitRepoStatus } from "../shared/git";

vi.mock("../services/promptTemplates", () => ({
  readWorkspacePromptTemplate: vi.fn(async (id) => bundledPrompt(id)),
}));

function harnessStatus(overrides: Partial<GitRepoStatus> = {}): GitRepoStatus {
  return {
    repoRoot: "/workspace/pivan-workspace",
    displayName: "pivan-workspace",
    rootKind: "harness-control",
    rootKindLabel: "Harness control root",
    repoName: "pivan-workspace",
    worktreeName: null,
    branch: "main",
    upstream: "origin/main",
    aheadBy: 1,
    behindBy: 2,
    files: [
      { path: "/workspace/pivan-workspace/README.md", repoRelativePath: "README.md", status: "M" },
      {
        path: "/workspace/pivan-workspace/epics/E0007/INDEX.md",
        repoRelativePath: "epics/E0007/INDEX.md",
        status: "M",
      },
      { path: "/workspace/pivan-workspace/trace.md", repoRelativePath: "trace.md", status: "??" },
    ],
    ...overrides,
  };
}

describe("buildWorkspaceHarnessSyncRepairPrompt", () => {
  it("renders bounded harness diagnostics and safety instructions", async () => {
    const prompt = await buildWorkspaceHarnessSyncRepairPrompt({
      workspaceRoot: "/workspace/pivan-workspace",
      statuses: [harnessStatus()],
      indicator: {
        visible: true,
        status: "split",
        persistenceKey: "fixture-workspace-main",
        label: "Git ⇅ 1/2",
        tooltip: "Harness checkout has 1 commit ahead and 2 commits behind (main ↔ origin/main).",
        ariaLabel: "Harness git divergence: 1 commit ahead and 2 commits behind origin/main.",
      },
      changedFileLimit: 2,
    });

    expect(prompt).toContain("Workspace root: /workspace/pivan-workspace");
    expect(prompt).toContain("Harness repo: pivan-workspace");
    expect(prompt).toContain("Harness root: /workspace/pivan-workspace");
    expect(prompt).toContain("Ahead by: 1");
    expect(prompt).toContain("Behind by: 2");
    expect(prompt).toContain("Toolbar indicator: Git ⇅ 1/2");
    expect(prompt).toContain("Changed files: 3 total, showing 2, omitted 1");
    expect(prompt).toContain("Changed file 1 status: M");
    expect(prompt).toContain("Changed file 1 path: README.md");
    expect(prompt).not.toContain("trace.md");
    expect(prompt).toContain("re-check live git and workspace state before changing anything");
    expect(prompt).toContain("`resolve-conflicts`");
    expect(prompt).toContain("no file contents, diffs, secrets or long logs");
    expect(prompt).toContain(
      "docs/git-workflows.md#retained-content-publication-and-primary-reconciliation",
    );
    expect(prompt).toMatch(/local commit, publication, merge and primary alignment/i);
    expect(prompt).toContain("never reset or stash unrelated work");
    expect(prompt).toContain("Never delete Git locks directly");
    expect(prompt).toContain("pivan-harness git-index-lock inspect");
    expect(prompt).toContain("`eligible: true`");
  });

  it("marks unavailable diagnostics explicitly when harness status is missing", async () => {
    const prompt = await buildWorkspaceHarnessSyncRepairPrompt({
      workspaceRoot: null,
      statuses: null,
      indicator: { visible: false },
    });

    expect(prompt).toContain("Workspace root: unavailable");
    expect(prompt).toContain("Harness repo: unavailable");
    expect(prompt).toContain("Harness root: unavailable");
    expect(prompt).toContain("Changed files: unavailable — harness repo status is not loaded");
    expect(prompt).toContain("Toolbar indicator: not visible or unavailable");
  });
});
