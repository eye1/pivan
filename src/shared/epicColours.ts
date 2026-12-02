export type EpicColourAssignments = Record<string, number>;

const INITIAL_HUES = [210, 30, 120, 300, 75, 255, 165, 345];

export function epicColourIdentity(workspaceRoot: string, epicPath: string): string {
  return JSON.stringify([workspaceRoot, epicPath]);
}

export function assignEpicColours(
  previous: EpicColourAssignments,
  identities: readonly string[],
): EpicColourAssignments {
  let result = previous;
  let nextSlot = Object.keys(previous).length;
  for (const identity of identities) {
    if (Object.prototype.hasOwnProperty.call(result, identity)) continue;
    if (result === previous) result = { ...previous };
    result[identity] = nextSlot++;
  }
  return result;
}

export function epicPillColours(slot: number) {
  const level = Math.floor(Math.log2(Math.max(1, slot / INITIAL_HUES.length)));
  const gaps = INITIAL_HUES.length * 2 ** level;
  const hue = INITIAL_HUES[slot] ?? (30 + (slot - gaps + 0.5) * (360 / gaps)) % 360;
  return {
    color: `hsl(${hue} 80% 85%)`,
    backgroundColor: `hsl(${hue} 45% 20%)`,
    borderColor: `hsl(${hue} 45% 45%)`,
  };
}
