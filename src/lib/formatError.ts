/** Format an unknown error value into a human-readable string.
 *  Safe to call with anything thrown by a try/catch block. */
export function formatError(error: unknown, context: string): string {
  const message = error instanceof Error ? error.message : String(error);
  return `Failed to ${context}: ${message}`;
}
