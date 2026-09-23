import type { WorkspaceCiMonitorRecord } from "../../../shared/monitoring";

const DEFAULT_MAX_LINES = 3;
const DEFAULT_MAX_LINE_LENGTH = 160;

const FAILURE_SIGNAL_PATTERN =
  /(?:\b(?:error|failed|failure|traceback|panic|exception|invalid|missing|mismatch|malformed|denied|unauthorized|forbidden|timeout|timed out|blocked by|unrecognized arguments|permission denied|could not|cannot|can't|expecting)\b|schema drift|exited with\s+\d+)/i;
const ACTIONABLE_PATH_PATTERN =
  /(?:\bepics\/|\bE\d{4}\b|\bT\d{3,}\b|INDEX\.md|checklist\.md|plan\.md|trace\.md|kanban\.json|README\.md|epic\.md)/i;
const ROUTINE_SUCCESS_PATTERN =
  /(?:^✅|\b(?:passed|success|succeeded|clean|ok|repaired generated progress|repairing generated progress)\b)/i;
const ROUTINE_HEADING_PATTERN = /^(?:stdout|stderr):$/i;

const LOCAL_HARNESS_CHECK_NO_DETAIL_DIAGNOSTIC =
  "No specific failing detail captured in the GUI snapshot; rerun the local Check or start repair to inspect live validation.";

type DiagnosticLineCandidate = {
  index: number;
  line: string;
  score: number;
  hasFailureSignal: boolean;
  hasActionablePath: boolean;
  routineSuccess: boolean;
};

export type LocalHarnessCheckDiagnosticExcerptOptions = {
  maxLines?: number;
  maxLineLength?: number;
};

function normalizeLine(line: string): string | null {
  const normalized = line.replace(/\s+/g, " ").trim();
  return normalized ? normalized : null;
}

function truncateLine(line: string, maxLineLength: number): string {
  const boundedLength = Math.max(1, maxLineLength);
  if (line.length <= boundedLength) return line;
  return `${line.slice(0, Math.max(0, boundedLength - 1)).trimEnd()}…`;
}

function scoreLine(line: string, index: number): DiagnosticLineCandidate {
  const hasFailureSignal = FAILURE_SIGNAL_PATTERN.test(line);
  const hasActionablePath = ACTIONABLE_PATH_PATTERN.test(line);
  const routineSuccess = ROUTINE_SUCCESS_PATTERN.test(line);
  const heading = ROUTINE_HEADING_PATTERN.test(line);
  let score = 0;

  if (hasFailureSignal) score += 100;
  if (hasActionablePath) score += 45;
  if (/\b(?:ERROR|FAILED|FAILURE|Traceback)\b/.test(line)) score += 30;
  if (/\b(?:json|schema|delimiter|argument|permission|missing|invalid|mismatch)\b/i.test(line)) {
    score += 20;
  }
  if (routineSuccess) score -= 80;
  if (heading) score -= 40;
  score -= Math.min(index, 20) * 0.01;

  return { index, line, score, hasFailureSignal, hasActionablePath, routineSuccess };
}

function uniqueNormalizedLines(value: string | null | undefined): string[] {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const rawLine of value?.split(/\r?\n/) ?? []) {
    const line = normalizeLine(rawLine);
    if (!line) continue;
    const key = line.toLocaleLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(line);
  }
  return lines;
}

export function localHarnessCheckDiagnosticExcerpt(
  record: WorkspaceCiMonitorRecord | null | undefined,
  options: LocalHarnessCheckDiagnosticExcerptOptions = {},
): string[] {
  if (!record || record.source !== "local-harness") {
    return [LOCAL_HARNESS_CHECK_NO_DETAIL_DIAGNOSTIC];
  }

  const maxLines = Math.max(1, options.maxLines ?? DEFAULT_MAX_LINES);
  const maxLineLength = Math.max(1, options.maxLineLength ?? DEFAULT_MAX_LINE_LENGTH);
  const candidates = uniqueNormalizedLines(record.error)
    .map((line, index) => scoreLine(line, index))
    .filter((candidate) => !ROUTINE_HEADING_PATTERN.test(candidate.line));

  const strongestFailureScore = Math.max(
    0,
    ...candidates
      .filter((candidate) => candidate.hasFailureSignal || candidate.hasActionablePath)
      .map((candidate) => candidate.score),
  );
  const usefulCandidates = candidates.filter((candidate) => {
    if (candidate.routineSuccess && strongestFailureScore > candidate.score) return false;
    return candidate.hasFailureSignal || candidate.hasActionablePath || candidate.score >= 40;
  });

  if (!usefulCandidates.length || strongestFailureScore <= 0) {
    return [LOCAL_HARNESS_CHECK_NO_DETAIL_DIAGNOSTIC];
  }

  return usefulCandidates
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, maxLines)
    .sort((left, right) => left.index - right.index)
    .map((candidate) => truncateLine(candidate.line, maxLineLength));
}
