import type { KanbanTransition } from "../../../shared/kanban";

/** Used only by start writers to preserve a legacy first start during a new launch. */
export function resolveLegacyImplementationStart(
  transitions: KanbanTransition[],
  notAfter = Infinity,
): string | null {
  let first: { at: string; value: number } | null = null;
  for (const transition of transitions) {
    const phase = transition.phase?.trim().toLowerCase();
    const explicit = phase === "implementation" || phase === "coding";
    const laneEntry =
      transition.toLane === "Coding" &&
      transition.fromLane != null &&
      transition.fromLane !== "Coding";
    if (!explicit && !laneEntry) continue;
    const value = parseImplementationTimestamp(transition.at);
    if (
      value === null ||
      value > notAfter ||
      (explicit && transition.toLane != null && transition.toLane !== "Coding") ||
      (laneEntry && phase && !explicit)
    ) {
      throw new Error(
        "Invalid or contradictory legacy implementation-start evidence; review before starting another run.",
      );
    }
    if (!first || value < first.value) first = { at: transition.at!, value };
  }
  for (const transition of transitions) {
    if (transition.toLane !== "Done" && transition.fromLane !== "Done") continue;
    const boundary = parseImplementationTimestamp(transition.at);
    if (
      boundary === null ||
      !first ||
      first.value > boundary ||
      (transition.fromLane === "Done" && transition.toLane !== "Done" && first.value === boundary)
    ) {
      throw new Error(
        "Legacy reopened history does not establish an original implementation start before completion; review before starting another run.",
      );
    }
  }
  return first?.at ?? null;
}

/** A launch instant must be explicit; never reinterpret local wall time as UTC. */
export function parseImplementationTimestamp(value: string | null | undefined): number | null {
  const trimmed = value?.trim();
  const match = trimmed?.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/,
  );
  if (!match || !trimmed) return null;
  const [, year, month, day, hour, minute, second] = match;
  // Date.parse normalizes some invalid calendar dates (for example February 30).
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (
    calendar.getUTCFullYear() !== Number(year) ||
    calendar.getUTCMonth() + 1 !== Number(month) ||
    calendar.getUTCDate() !== Number(day) ||
    Number(hour) > 23 ||
    Number(minute) > 59 ||
    Number(second) > 59
  )
    return null;
  const at = Date.parse(trimmed);
  return Number.isFinite(at) ? at : null;
}
