export function toolLogLinkUnavailable(
  selectedRoot: string | undefined,
  originRoot: string | undefined,
): string | undefined {
  if (!selectedRoot) return "No workspace is selected";
  if (originRoot !== undefined && originRoot !== selectedRoot)
    return "Origin workspace is no longer selected";
  return undefined;
}
