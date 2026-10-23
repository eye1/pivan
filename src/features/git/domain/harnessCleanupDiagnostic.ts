/** Native error is the cause; a watcher reason is only optional trigger context.
 * JSON quoting prevents control characters in paths/errors from forging lines. */
export function harnessCleanupFailure(error: string, trigger: string): string {
  const bounded = (value: string, limit: number) =>
    JSON.stringify(value.length > limit ? `${value.slice(0, limit)}…` : value);
  return `Workspace operational sync blocked: ${bounded(error, 18000)}. Cleanup trigger (not necessarily the cause): ${bounded(trigger, 240)}.`;
}
