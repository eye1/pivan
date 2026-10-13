/** Stable completion display from owner timestamps, never a live elapsed timer. */
export function schedulerExecutionDuration(
  startedAt: number | null | undefined,
  finishedAt: number | null | undefined,
): string {
  if (
    typeof startedAt !== "number" ||
    typeof finishedAt !== "number" ||
    !Number.isFinite(startedAt) ||
    !Number.isFinite(finishedAt)
  )
    return "—";

  const elapsed = finishedAt - startedAt;
  if (!Number.isFinite(elapsed) || elapsed < 0) return "—";

  const milliseconds = Math.floor(elapsed);
  const seconds = Math.floor(milliseconds / 1000);
  if (seconds >= 60) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;

  const remainder = milliseconds % 1000;
  if (seconds === 0) return remainder === 0 ? "0s" : `${remainder}ms`;
  return remainder === 0 ? `${seconds}s` : `${seconds}s ${remainder}ms`;
}
