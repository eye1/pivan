/** Session-only slots: retained even when an epic or workspace temporarily disappears. */
export type EpicColourAssignments = Record<string, number>;

const INITIAL_HUES = [210, 35, 155, 280, 345, 65, 185, 310];

export function epicColourIdentity(workspaceRoot: string, epicPath: string): string {
  return JSON.stringify([workspaceRoot, epicPath]);
}

/** Pure append-only allocation. Neither order changes nor absent epics recycle slots. */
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
  // Extend rather than wrap the seed palette. Golden-angle steps spread extra hues;
  // labels remain authoritative as perceptual separation decreases on large boards.
  const hue = INITIAL_HUES[slot] ?? (95 + (slot - INITIAL_HUES.length) * 137.50776405003785) % 360;
  return {
    color: `hsl(${hue} 80% 85%)`,
    backgroundColor: `hsl(${hue} 45% 20%)`,
    borderColor: `hsl(${hue} 45% 45%)`,
  };
}
