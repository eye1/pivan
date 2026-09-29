import { localHarnessCheckDiagnosticExcerpt } from "../domain/localHarnessCheckDiagnostics";
import { classifyLocalHarnessCheck } from "../domain/localCiHistoryPolicy";
import { renderWorkspacePromptTemplate } from "../../../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../../../services/promptTemplates";
import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";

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

function unavailable(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === "") return "unavailable";
  return String(value);
}

function boundedText(value: string | null | undefined, limit: number): string {
  if (!value) return "none in GUI snapshot";
  const boundedLimit = Math.max(0, limit);
  if (value.length <= boundedLimit) return value;
  return `… output truncated to last ${boundedLimit} characters …\n${value.slice(-boundedLimit)}`;
}

function checksSection(
  label: string,
  checks: WorkspaceCiMonitorRecord["failingChecks"],
  limit: number,
): string[] {
  if (!checks.length) return [`- ${label}: none in GUI snapshot.`];
  const boundedLimit = Math.max(0, limit);
  const shown = checks.slice(0, boundedLimit);
  const overflow = Math.max(0, checks.length - shown.length);
  const lines = [`- ${label} (${checks.length} total, showing ${shown.length}):`];
  for (const check of shown) {
    const state = [check.status, check.conclusion].filter(Boolean).join("/") || "state unknown";
    lines.push(`  - ${check.name} — ${state}`);
  }
  if (overflow > 0) lines.push(`  - … ${overflow} more check(s) omitted by the prompt cap.`);
  return lines;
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
  return [
    "## GUI snapshot diagnostics",
    "",
    `- Workspace root: ${unavailable(workspaceRoot)}`,
    `- Source: ${unavailable(record?.source)}`,
    `- State: ${unavailable(record?.state)}`,
    `- Summary: ${unavailable(record?.summary)}`,
    `- Checked at: ${unavailable(record?.checkedAt)}`,
    `- Local check sweep in flight: ${sweepInFlight ? "yes" : "no"}`,
    `- Last local check sweep completion: ${unavailable(lastSweepAt)}`,
    `- Last local check scheduler error: ${unavailable(lastError)}`,
    `- Local Check category: ${classification ? `${classification.severity} / ${classification.signature}` : "unclassified"}`,
    `- Category operator action: ${classification?.operatorAction ?? "confirm live state before repair"}`,
    "- Failure-focused diagnostic excerpt:",
    ...localHarnessCheckDiagnosticExcerpt(focusedRecord, { maxLines: 4, maxLineLength: 180 }).map(
      (line) => `  ${line}`,
    ),
    ...checksSection("Failing checks", record?.failingChecks ?? [], checkLimit),
    ...checksSection("Pending checks", record?.pendingChecks ?? [], checkLimit),
    "- Bounded error/output snapshot:",
    ...boundedText(record?.error ?? lastError, errorCharLimit)
      .split("\n")
      .map((line) => `  ${line}`),
  ].join("\n");
}

export async function buildWorkspaceLocalHarnessCheckRepairPrompt(
  input: LocalHarnessCheckRepairPromptInput,
): Promise<string> {
  const template = await readWorkspacePromptTemplate("local-harness-check-repair");
  return renderWorkspacePromptTemplate(template, ["diagnosticsBlock"], ["diagnosticsBlock"], {
    diagnosticsBlock: buildLocalHarnessCheckRepairDiagnostics(input),
  });
}
