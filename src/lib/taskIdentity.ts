/** Canonical IDs only. Historical associations are a separate evidence boundary. */
export function isCanonicalTaskId(value: string): boolean {
  return /^T(?!0000)[0-9]{4}$/.test(value) && value.length === 5;
}

export function isCanonicalTaskDirectory(value: string): boolean {
  const separator = value.indexOf("-");
  return (
    value === value.trim() &&
    separator === 5 &&
    isCanonicalTaskId(value.slice(0, separator)) &&
    /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.slice(separator + 1))
  );
}

/** Invalid/legacy candidates must trigger a scan so native migration diagnostics surface. */
export function isTaskDirectoryCandidate(value: string): boolean {
  return value.startsWith("T") || /^t\p{Number}/u.test(value);
}
