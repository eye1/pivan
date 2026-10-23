import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import type { GitRepoStatus, MultiRepoGitStatus } from "../../../shared/git";
import type { HarnessDivergenceIndicatorView } from "../../../shared/git";

const DEFAULT_CHANGED_FILE_LIMIT = 12;

export type HarnessSyncRepairPromptInput = {
  workspaceRoot?: string | null;
  statuses?: MultiRepoGitStatus | null;
  indicator?: HarnessDivergenceIndicatorView | null;
  changedFileLimit?: number;
};

function unavailable(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "unavailable";
  return String(value);
}

function countLabel(value: number | null | undefined): string {
  if (value === null || value === undefined) return "unavailable";
  return String(value);
}

function findHarnessStatus(statuses?: MultiRepoGitStatus | null): GitRepoStatus | null {
  return statuses?.find((repo) => repo.rootKind === "harness-control") ?? null;
}

function changedFilesSection(harness: GitRepoStatus | null, limit: number): string[] {
  if (!harness) return ["- Changed files: unavailable — harness repo status is not loaded."];
  const files = harness.files ?? [];
  if (files.length === 0) return ["- Changed files: none in the GUI snapshot."];

  const boundedLimit = Math.max(0, limit);
  const shown = files.slice(0, boundedLimit);
  const overflow = Math.max(0, files.length - shown.length);
  const lines = [`- Changed files (${files.length} total, showing ${shown.length}):`];
  for (const file of shown) {
    lines.push(`  - ${file.status || "?"} ${file.repoRelativePath || file.path}`);
  }
  if (overflow > 0) lines.push(`  - … ${overflow} more changed file(s) omitted by the prompt cap.`);
  return lines;
}

function buildHarnessSyncRepairDiagnostics({
  workspaceRoot,
  statuses,
  indicator,
  changedFileLimit = DEFAULT_CHANGED_FILE_LIMIT,
}: HarnessSyncRepairPromptInput): string {
  const harness = findHarnessStatus(statuses);
  const visibleIndicator = indicator?.visible ? indicator : null;
  return [
    "## GUI snapshot diagnostics",
    "",
    `- Workspace root: ${unavailable(workspaceRoot)}`,
    `- Harness repo/root: ${unavailable(harness?.displayName)} (${unavailable(harness?.repoRoot)})`,
    `- Root kind label: ${unavailable(harness?.rootKindLabel)}`,
    `- Branch: ${unavailable(harness?.branch)}`,
    `- Upstream: ${unavailable(harness?.upstream)}`,
    `- Ahead by: ${countLabel(harness?.aheadBy)}`,
    `- Behind by: ${countLabel(harness?.behindBy)}`,
    `- Toolbar indicator: ${visibleIndicator ? `${visibleIndicator.label} — ${visibleIndicator.tooltip}` : "not visible or unavailable"}`,
    ...changedFilesSection(harness, changedFileLimit),
  ].join("\n");
}

export async function buildWorkspaceHarnessSyncRepairPrompt(
  input: HarnessSyncRepairPromptInput,
): Promise<string> {
  const template = await readWorkspacePromptTemplate("harness-sync-repair");
  return renderWorkspacePromptTemplate(template, ["diagnosticsBlock"], ["diagnosticsBlock"], {
    diagnosticsBlock: buildHarnessSyncRepairDiagnostics(input),
  });
}

export function buildHarnessSyncRepairPrompt({
  workspaceRoot,
  statuses,
  indicator,
  changedFileLimit = DEFAULT_CHANGED_FILE_LIMIT,
}: HarnessSyncRepairPromptInput): string {
  const harness = findHarnessStatus(statuses);
  const visibleIndicator = indicator?.visible ? indicator : null;
  const diagnostics = [
    "## GUI snapshot diagnostics",
    "",
    `- Workspace root: ${unavailable(workspaceRoot)}`,
    `- Harness repo/root: ${unavailable(harness?.displayName)} (${unavailable(harness?.repoRoot)})`,
    `- Root kind label: ${unavailable(harness?.rootKindLabel)}`,
    `- Branch: ${unavailable(harness?.branch)}`,
    `- Upstream: ${unavailable(harness?.upstream)}`,
    `- Ahead by: ${countLabel(harness?.aheadBy)}`,
    `- Behind by: ${countLabel(harness?.behindBy)}`,
    `- Toolbar indicator: ${visibleIndicator ? `${visibleIndicator.label} — ${visibleIndicator.tooltip}` : "not visible or unavailable"}`,
    ...changedFilesSection(harness, changedFileLimit),
  ];

  return [
    "You are a Pivan harness-sync repair Pi session launched from the Pivan toolbar indicator.",
    "",
    "Goal: diagnose and resolve the harness/control checkout sync drift on a best-effort basis while following AGENTS.md and the canonical Pivan task workflow.",
    "",
    ...diagnostics,
    "",
    "## Instructions",
    "",
    "1. Treat the GUI diagnostics above as a bounded snapshot only; re-check live git/workspace state before changing anything.",
    "2. Preserve user/source work. Do not discard, overwrite, force-push, or reset local changes unless the operator explicitly approves the exact action.",
    "3. Keep repair scope to the harness/control workspace checkout. Do not modify reviewed deliverable repos under repos/** unless the operator creates/activates an appropriate task for that repo work.",
    "4. Prefer safe native/ordinary git operations that bring the primary harness checkout back in sync with origin/main while respecting protected-branch and task-state rules.",
    "5. If you find conflicts, unsafe branch state, missing credentials/network, failed guardrails needing judgment, or any protected-branch/deploy/bypass gate, stop and report the blocker instead of forcing a repair.",
    "6. A cleanup trigger path is not the cause. Inspect actual local-ahead commits and their paths/owners. Retained task content stays outside automatic operational sync: use docs/git-workflows.md#retained-content-publication-and-primary-reconciliation for an explicitly reviewed feature-worktree/PR and ancestry-preserving reconciliation. Report local commit, publication, merge and primary alignment separately. If merge policy cannot preserve ancestry, stop for operator reconciliation; never reset/stash unrelated work or delete Git locks.",
    "7. Keep diagnostics bounded: summarize status, changed paths/counts, commands, and outcomes; do not paste file contents, diffs, secrets, or unbounded logs into the conversation.",
    "",
    "Begin by confirming the active workspace root, branch/upstream/ahead/behind counts, dirty files, and whether Pivan native sync is still pending. Then repair what is safe and record the exact outcome and next gate.",
  ].join("\n");
}
