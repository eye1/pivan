import { classifyLocalHarnessCheck } from "../lib/localCiHistoryPolicy";
import { renderWorkspacePromptTemplate } from "../lib/workspacePromptRenderer";
import { readWorkspacePromptTemplate } from "../services/promptTemplates";
import type { WorkspaceCiMonitorRecord } from "../types";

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

export function buildLocalHarnessCheckRepairPrompt({
  workspaceRoot,
  record,
  sweepInFlight = false,
  lastSweepAt = null,
  lastError = null,
  checkLimit = DEFAULT_CHECK_LIMIT,
  errorCharLimit = DEFAULT_ERROR_CHAR_LIMIT,
}: LocalHarnessCheckRepairPromptInput): string {
  const classification = classifyLocalHarnessCheck(record);
  const diagnostics = [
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
    ...checksSection("Failing checks", record?.failingChecks ?? [], checkLimit),
    ...checksSection("Pending checks", record?.pendingChecks ?? [], checkLimit),
    "- Bounded error/output snapshot:",
    ...boundedText(record?.error ?? lastError, errorCharLimit)
      .split("\n")
      .map((line) => `  ${line}`),
  ];

  return [
    "You are a Pivan local harness Check repair Pi session launched from the Pivan toolbar indicator.",
    "",
    "Goal: diagnose and safely repair a failed or unavailable local harness Check while following AGENTS.md and the canonical Pivan task workflow.",
    "",
    ...diagnostics,
    "",
    "## Instructions",
    "",
    "1. Treat the GUI diagnostics above as a bounded snapshot only; re-check live workspace, task, branch, and local harness state before changing anything.",
    "2. This repair session is authorized to perform bounded operational harness/control repairs without creating a separate task when the work only restores current local-check health using existing deterministic Pivan helpers or generated-state synchronization.",
    "3. Do not create a new task for routine generated summary, progress, checklist, kanban, or INDEX repair when the repair is limited to making the existing harness/control state internally consistent and validation-clean.",
    "4. Use the active Pivan task workflow for durable source, docs, config, shared harness, skill, script-behavior, workflow, release-artifact, or policy changes. Create or switch tasks only when the repair expands beyond bounded operational generated-state repair.",
    "5. Preserve user/source work. Do not discard, overwrite, force-push, reset, auto-commit, or silently rewrite non-generated task state unless the operator explicitly approves the exact action.",
    "6. It is safe to rerun local checks and deterministic generated-progress repair commands when current branch/workspace state makes that safe; keep command output bounded and record evidence.",
    "7. Keep repair scope to the harness/control workspace checkout unless the operator creates or activates an appropriate source-repo task.",
    "8. Stop for foreign locks, conflicts, unsafe branch/worktree state, missing credentials/network, failed guardrails needing judgment, protected-branch/deploy/bypass gates, validation-semantics changes, or unclear scope.",
    "9. Do not weaken shared harness validation semantics, generated-progress correctness, checklist verification, or script-test coverage as part of a repair unless an approved task explicitly authorizes that policy change.",
    "",
    "Begin by confirming the active workspace root, primary harness checkout branch/upstream/dirty state, current task lock context, and the latest local harness check result. Then repair what is safe and report the exact outcome and next gate.",
  ].join("\n");
}
