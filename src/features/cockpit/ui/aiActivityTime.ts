export interface AiActivityRecordedTime {
  /** Local calendar date and time of the recorded instant. */
  label: string;
  /** Machine-readable instant for a semantic `<time>` element. */
  iso: string;
}

/**
 * Formats a recorded activity timestamp (epoch milliseconds) in the local timezone.
 * Epoch zero is a valid instant; non-finite or out-of-range values are unavailable.
 */
export function formatAiActivityRecordedTime(
  ts: number,
  locales?: string,
  timeZone?: string,
): AiActivityRecordedTime | null {
  if (!Number.isFinite(ts)) return null;
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return null;
  return {
    label: new Intl.DateTimeFormat(locales, {
      dateStyle: "medium",
      timeStyle: "medium",
      timeZone,
    }).format(date),
    iso: date.toISOString(),
  };
}
