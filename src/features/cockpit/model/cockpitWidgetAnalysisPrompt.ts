import { renderBundledPromptTemplate } from "../../../lib/bundledPromptRenderer";
import type { BundledPromptTemplate } from "../../../services/promptTemplates";
import { deriveAiSessionContext } from "../../../shared/aiSessionContext";
import type { PiRpcActivityEntry, PiRpcActivityHydrateRef } from "../../../shared/piActivity";
import type { ToolCallEvidence } from "../../../shared/piToolEvidence";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
  sortContextLoadsByReadSize,
} from "../domain/cockpitGeneral";

export const WIDGET_ANALYSES = {
  largestFileReads: {
    label: "Largest files read",
    question:
      "Why were these reads large? Distinguish returned bytes from actual file size; inferred rows are Bash reads sized from the file and line range, not returned bytes. Assess bloat/duplication, splitting/densifying and whether offset/limit partial reads would suffice. Distinguish generated evidence/output (fix the producer, e.g. summary mode) from tracked docs/skills (split/densify their owner); state unknown ownership rather than assume it.",
  },
  contextLoads: {
    label: "Context files read",
    question:
      "Assess oversized/repeated skill, AGENTS and task/epic-file loads, duplicate harness generations and avoidable reloads; inferred rows come from Bash commands, not the read tool. Preserve distinct original paths/generations and necessary prereads; do not assume every reread violates current guidance.",
  },
  longestToolCalls: {
    label: "Longest lasting tool calls",
    question:
      "Diagnose slow commands/timeouts and useful parallelization/backgrounding opportunities, respecting actual concurrency, process and foreground-ownership gates. Preserve native execution versus observed duration bases.",
  },
  largestToolResults: {
    label: "Largest tool results",
    question:
      "Diagnose noisy output and quieter/summary modes at the real producer. Do not conflate read tools with non-read results or call unavailable sizes exact.",
  },
  wastedToolCalls: {
    label: "Wasted tool calls",
    question:
      "Why did the model waste these calls? Group by kind and root cause (guessed paths, stale edit text, CLI misuse, quoting, guard-blocked scans, missing timeouts). Judge whether the model or the guidance is at fault, and ask what would improve tool-use quality, without erasing distinct attempts or creating one ticket per call.",
  },
} as const;
export type CockpitAnalysisWidget = keyof typeof WIDGET_ANALYSES;

function deriveWidgetEvidence(activityLog: PiRpcActivityEntry[]) {
  const context = deriveAiSessionContext(activityLog);
  return {
    largestFileReads: deriveLargestExactFileReads(activityLog, null).rows,
    contextLoads: sortContextLoadsByReadSize(context.contextLoads),
    longestToolCalls: deriveLongestLastingToolCalls(activityLog, null).rows,
    largestToolResults: deriveLargestExactToolResults(activityLog, null).rows,
    wastedToolCalls: context.wastedToolCalls,
  };
}

function preview(text: string): string {
  return text.length <= 240 ? text : `${text.slice(0, 240)}… [preview truncated]`;
}

function locator(evidence: ToolCallEvidence | undefined, rawSessionPath: string | null) {
  const reference = (ref: PiRpcActivityHydrateRef | null | undefined) =>
    ref
      ? {
          ...ref,
          selectedFileMatch: rawSessionPath ? ref.sessionPath === rawSessionPath : null,
        }
      : null;
  return {
    toolUseId: evidence?.toolUseId ?? null,
    exactResultBytes: evidence?.exactResultBytes ?? null,
    durationMs: evidence?.durationMs ?? null,
    durationBasis: evidence?.durationBasis ?? null,
    sessionPath: rawSessionPath,
    inputRef: reference(evidence?.inputRef),
    resultRef: reference(evidence?.resultRef),
    ...(evidence?.conflictingHydration
      ? { conflictingHydration: evidence.conflictingHydration }
      : {}),
  };
}

export function buildCockpitWidgetAnalysisPrompt(
  template: BundledPromptTemplate,
  input: {
    widget: CockpitAnalysisWidget;
    activityLog: PiRpcActivityEntry[];
    workspaceRoot: string;
    taskPath: string | null;
    rawSessionPath: string | null;
    sourceSessionId: string;
    capturedAt: number;
  },
) {
  const evidence = deriveWidgetEvidence(input.activityLog);
  const target = evidence[input.widget];
  const calls = (rows: (typeof evidence.largestFileReads)[number]["contributions"] | undefined) =>
    (rows ?? []).map((call) => ({
      ...call,
      ...locator(call, input.rawSessionPath),
      basis: call.inferred ? "inferred" : "exact",
      ...(call.inferred ? { sourceBashToolId: call.toolUseId } : {}),
    }));
  let rows: unknown[];
  switch (input.widget) {
    case "largestFileReads":
      rows = evidence.largestFileReads.map((row) => ({
        basis: row.basis,
        path: row.filePath,
        ...(row.basis === "inferred"
          ? { estimatedBytes: row.bytes }
          : { returnedBytes: row.bytes }),
        readCount: row.readCount,
        ts: row.ts,
        contributions: calls(row.contributions),
      }));
      break;
    case "contextLoads":
      rows = evidence.contextLoads.map((row) => ({
        basis: row.basis,
        kind: row.kind,
        name: row.name,
        path: row.path,
        readCount: row.readCount,
        lastReadTs: row.lastReadTs,
        size: row.size,
        contributions: calls(row.contributions),
      }));
      break;
    case "wastedToolCalls":
      rows = evidence.wastedToolCalls.map((row) => ({
        ...locator(row.evidence, input.rawSessionPath),
        name: row.name,
        ts: row.ts,
        status: "error",
        wasteKind: row.kind,
        inputSummary: preview(row.summary),
        path: row.filePath ?? null,
        resultPreview: preview(row.result),
      }));
      break;
    default:
      rows = evidence[input.widget].map((row) => ({
        ...locator(row.evidence, input.rawSessionPath),
        name: row.name,
        ts: row.ts,
        status: row.status,
        path: row.filePath,
        inputSummary: preview(row.inputDetail),
        resultPreview: preview(row.preview),
        ...("durationMs" in row
          ? { durationMs: row.durationMs, durationBasis: row.durationBasis }
          : { exactResultBytes: row.bytes }),
      }));
  }
  const packet = {
    widget: WIDGET_ANALYSES[input.widget].label,
    workspaceRoot: input.workspaceRoot,
    sourceSessionId: input.sourceSessionId,
    sourceTaskPath: input.taskPath,
    rawSessionPath: input.rawSessionPath,
    capturedAt: new Date(input.capturedAt).toISOString(),
    activityEntries: input.activityLog.length,
    timestampUnits: "ts/lastReadTs are Unix milliseconds",
    targetCount: target.length,
    targetRows: rows,
    otherWidgetCounts: Object.fromEntries(
      Object.entries(evidence)
        .filter(([key]) => key !== input.widget)
        .map(([key, value]) => [key, value.length]),
    ),
  };
  const values = {
    widgetLabel: WIDGET_ANALYSES[input.widget].label,
    widgetQuestion: WIDGET_ANALYSES[input.widget].question,
    evidenceJson: JSON.stringify(packet, null, 2),
  };
  const keys = Object.keys(values);
  return {
    hasEvidence: target.length > 0,
    prompt: renderBundledPromptTemplate(template, keys, keys, values),
  };
}

export function buildRequiredCockpitWidgetAnalysisPrompt(
  ...args: Parameters<typeof buildCockpitWidgetAnalysisPrompt>
): string {
  const model = buildCockpitWidgetAnalysisPrompt(...args);
  if (!model.hasEvidence) throw new Error("No eligible evidence remains in this widget.");
  return model.prompt;
}
