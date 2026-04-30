export function resolveRememberedTaskPath(
  rememberedTaskPathOverride: string | null | undefined,
  terminalSessionTaskPaths: Record<number, string | null>,
  sessionId: number,
): string | null {
  return rememberedTaskPathOverride !== undefined
    ? rememberedTaskPathOverride
    : (terminalSessionTaskPaths[sessionId] ?? null);
}
