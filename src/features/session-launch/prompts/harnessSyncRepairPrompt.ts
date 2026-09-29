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
