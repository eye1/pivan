import {
  MIN_LARGEST_RESULT_BYTES,
  MIN_LONGEST_TOOL_CALL_DURATION_MS,
} from "../../features/cockpit/domain/cockpitIndicatorCutoffs";

export const qualifyingDuration = (offset = 0) => MIN_LONGEST_TOOL_CALL_DURATION_MS + offset;
export const belowDuration = () => MIN_LONGEST_TOOL_CALL_DURATION_MS - 1;
export const qualifyingResultBytes = (offset = 0) => MIN_LARGEST_RESULT_BYTES + offset;
export const belowResultBytes = () => MIN_LARGEST_RESULT_BYTES - 1;

export function expectedSizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const unit = bytes < 1024 * 1024 ? "KB" : "MB";
  const value = bytes / (unit === "KB" ? 1024 : 1024 * 1024);
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${unit}`;
}

export function expectedDurationLabel(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)} s`;
  const seconds = Math.round(ms / 1000);
  const minutes = Math.floor(seconds / 60);
  return minutes < 60
    ? `${minutes}m ${String(seconds % 60).padStart(2, "0")}s`
    : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
}
