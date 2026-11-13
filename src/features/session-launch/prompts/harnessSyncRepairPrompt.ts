import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import {
  readWorkspacePromptTemplate,
  type WorkspacePromptTemplate,
} from "../../../services/promptTemplates";
import type { GitRepoStatus, MultiRepoGitStatus } from "../../../shared/git";
import type { HarnessDivergenceIndicatorView } from "../../../shared/git";

import {
  diagnosticField as field,
  diagnosticLimit,
  repairDiagnosticSection,
} from "../../../lib/repairDiagnosticPresentation";

const DEFAULT_CHANGED_FILE_LIMIT = 12;

export type HarnessSyncRepairPromptInput = {
  workspaceRoot?: string | null;
  statuses?: MultiRepoGitStatus | null;
  indicator?: HarnessDivergenceIndicatorView | null;
  changedFileLimit?: number;
};

function findHarnessStatus(statuses?: MultiRepoGitStatus | null): GitRepoStatus | null {
  return statuses?.find((repo) => repo.rootKind === "harness-control") ?? null;
}

function changedFilesSection(harness: GitRepoStatus | null, limit: number): string[] {
  if (!harness)
    return [field("Changed files", "unavailable — harness repo status is not loaded", 128)];
  const files = harness.files ?? [];
  if (files.length === 0) return [field("Changed files", "none in the GUI snapshot", 128)];
  const shown = files.slice(0, diagnosticLimit(limit, DEFAULT_CHANGED_FILE_LIMIT));
  return [
    field(
      "Changed files",
      `${files.length} total, showing ${shown.length}, omitted ${files.length - shown.length}`,
      128,
    ),
    ...shown.flatMap((file, index) => [
      field(`Changed file ${index + 1} status`, file.status || "?", 128),
      field(`Changed file ${index + 1} path`, file.repoRelativePath || file.path, 768),
    ]),
  ];
}

function buildHarnessSyncRepairDiagnostics({
  workspaceRoot,
  statuses,
  indicator,
  changedFileLimit = DEFAULT_CHANGED_FILE_LIMIT,
}: HarnessSyncRepairPromptInput): string {
  const harness = findHarnessStatus(statuses);
  const visibleIndicator = indicator?.visible ? indicator : null;
  return repairDiagnosticSection([
    field("Workspace root", workspaceRoot, 768),
    field("Harness repo", harness?.displayName),
    field("Harness root", harness?.repoRoot, 768),
    field("Root kind label", harness?.rootKindLabel),
    field("Branch", harness?.branch, 512),
    field("Upstream", harness?.upstream, 512),
    field("Ahead by", harness?.aheadBy, 128),
    field("Behind by", harness?.behindBy, 128),
    field("Toolbar indicator", visibleIndicator?.label ?? "not visible or unavailable"),
    field("Toolbar tooltip", visibleIndicator?.tooltip, 512),
    ...changedFilesSection(harness, changedFileLimit),
  ]);
}

export async function buildWorkspaceHarnessSyncRepairPrompt(
  input: HarnessSyncRepairPromptInput,
): Promise<string> {
  const template = await readWorkspacePromptTemplate("harness-sync-repair");
  return renderWorkspacePromptTemplate(template, ["diagnosticsBlock"], ["diagnosticsBlock"], {
    diagnosticsBlock: buildHarnessSyncRepairDiagnostics(input),
  });
}

/** Render a supplied template (tests pass the real compiled asset). */
export function buildHarnessSyncRepairPrompt(
  template: WorkspacePromptTemplate,
  input: HarnessSyncRepairPromptInput,
): string {
  return renderWorkspacePromptTemplate(template, ["diagnosticsBlock"], ["diagnosticsBlock"], {
    diagnosticsBlock: buildHarnessSyncRepairDiagnostics(input),
  });
}
