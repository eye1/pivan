export interface AiActivityRecordedTime {
  label: string;
  iso: string;
}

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
