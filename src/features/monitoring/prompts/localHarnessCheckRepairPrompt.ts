import { localHarnessCheckDiagnosticExcerpt } from "../domain/localHarnessCheckDiagnostics";
import { classifyLocalHarnessCheck } from "../domain/localCiHistoryPolicy";
import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import {
  readWorkspacePromptTemplate,
  type WorkspacePromptTemplate,
} from "../../../services/promptTemplates";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";

import {
  diagnosticField as field,
  diagnosticLimit,
  repairDiagnosticSection,
} from "../../../lib/repairDiagnosticPresentation";

const DEFAULT_CHECK_LIMIT = 8;
const DEFAULT_ERROR_CHAR_LIMIT = 2_400;

export type LocalHarnessCheckRepairPromptInput = {
  workspaceRoot?: string | null;
  record?: WorkspaceCiMonitorRecord | null;
  sweepInFlight?: boolean;
  lastSweepAt?: string | null;
  lastError?: string | null;
  checkLimit?: number;
  errorCharLimit?: number;
};

function checksSection(
  label: string,
  checks: WorkspaceCiMonitorRecord["failingChecks"],
  limit: number,
): string[] {
  if (!checks.length) return [field(label, "none in GUI snapshot", 128)];
  const shown = checks.slice(0, diagnosticLimit(limit, DEFAULT_CHECK_LIMIT));
  return [
    field(
      label,
      `${checks.length} total, showing ${shown.length}, omitted ${checks.length - shown.length}`,
      128,
    ),
    ...shown.flatMap((check, index) => [
      field(`${label} ${index + 1} name`, check.name, 128),
      field(`${label} ${index + 1} status`, check.status, 128),
      field(`${label} ${index + 1} conclusion`, check.conclusion, 128),
    ]),
  ];
}

function diagnosticRecord(
  record: WorkspaceCiMonitorRecord | null | undefined,
  lastError: string | null | undefined,
): WorkspaceCiMonitorRecord | null | undefined {
  if (record?.error || !lastError || record?.source !== "local-harness") return record;
  return { ...record, error: lastError };
}

function buildLocalHarnessCheckRepairDiagnostics({
  workspaceRoot,
  record,
  sweepInFlight = false,
  lastSweepAt = null,
  lastError = null,
  checkLimit = DEFAULT_CHECK_LIMIT,
  errorCharLimit = DEFAULT_ERROR_CHAR_LIMIT,
}: LocalHarnessCheckRepairPromptInput): string {
  const classification = classifyLocalHarnessCheck(record);
  const focusedRecord = diagnosticRecord(record, lastError);
  const errorLimit = diagnosticLimit(errorCharLimit, DEFAULT_ERROR_CHAR_LIMIT);
  return repairDiagnosticSection([
    field("Workspace root", workspaceRoot, 768),
    field("Source", record?.source, 192),
    field("State", record?.state, 192),
    field("Summary", record?.summary),
    field("Checked at", record?.checkedAt, 192),
    field("Local check sweep in flight", sweepInFlight ? "yes" : "no", 128),
    field("Last local check sweep completion", lastSweepAt, 192),
    field(
      "Local Check category",
      classification ? `${classification.severity} / ${classification.signature}` : "unclassified",
    ),
    field(
      "Category operator action",
      classification?.operatorAction ?? "confirm live state before repair",
    ),
    ...localHarnessCheckDiagnosticExcerpt(focusedRecord, {
      maxLines: 4,
      maxLineLength: Number.MAX_SAFE_INTEGER,
    }).map((line, index) =>
      field(
        `Failure-focused diagnostic excerpt ${index + 1} (derived, whitespace normalized)`,
        line,
        256,
        { payloadLimit: 180 },
      ),
    ),
    field("Bounded error/output snapshot (record error)", record?.error, 2_400, {
      tail: true,
      payloadLimit: errorLimit,
      absent: "none in GUI snapshot",
    }),
    field(
      "Last local check scheduler error",
      lastError && lastError === record?.error
        ? "same as record error above (shared snapshot)"
        : lastError,
      2_400,
      {
        tail: true,
        payloadLimit: lastError && lastError === record?.error ? undefined : errorLimit,
        absent: "none in GUI snapshot",
      },
    ),
    ...checksSection("Failing checks", record?.failingChecks ?? [], checkLimit),
    ...checksSection("Pending checks", record?.pendingChecks ?? [], checkLimit),
  ]);
}

export async function buildWorkspaceLocalHarnessCheckRepairPrompt(
  input: LocalHarnessCheckRepairPromptInput,
): Promise<string> {
  const template = await readWorkspacePromptTemplate("local-harness-check-repair");
  return renderWorkspacePromptTemplate(template, ["diagnosticsBlock"], ["diagnosticsBlock"], {
    diagnosticsBlock: buildLocalHarnessCheckRepairDiagnostics(input),
  });
}

/** Render a supplied template (tests pass the real compiled asset). */
export function buildLocalHarnessCheckRepairPrompt(
  template: WorkspacePromptTemplate,
  input: LocalHarnessCheckRepairPromptInput,
): string {
  return renderWorkspacePromptTemplate(template, ["diagnosticsBlock"], ["diagnosticsBlock"], {
    diagnosticsBlock: buildLocalHarnessCheckRepairDiagnostics(input),
  });
}
