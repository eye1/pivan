/**
 * Format an ISO 8601 timestamp as relative time: "7m 3s", "1d 2h 7m", "3w 2d".
 * Pure utility — no React, no side effects.
 */
export function formatRelativeTime(iso: string): string {
  if (!iso) return "";
  const then = new Date(iso).getTime();
  if (isNaN(then)) return "";
  let diff = Math.floor((Date.now() - then) / 1000);
  if (diff < 0) diff = 0;
  const weeks = Math.floor(diff / 604800);
  diff -= weeks * 604800;
  const days = Math.floor(diff / 86400);
  diff -= days * 86400;
  const hours = Math.floor(diff / 3600);
  diff -= hours * 3600;
  const minutes = Math.floor(diff / 60);
  const seconds = diff % 60;
  if (weeks > 0) return `${weeks}w ${days}d`;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds}s`;
  return `${seconds}s`;
}
