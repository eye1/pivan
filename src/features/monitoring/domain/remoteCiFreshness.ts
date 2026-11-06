/** Presentation age only: never rewrites evidence or treats future/invalid time as fresh. */
export function remoteCiAge(instant: number | undefined, now: number): string {
  if (instant === undefined) return "never checked";
  if (!Number.isFinite(instant)) return "time unavailable";
  if (instant > now) return "time is in the future";
  const seconds = Math.floor((now - instant) / 1000);
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
