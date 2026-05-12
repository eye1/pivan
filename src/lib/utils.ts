/** Clamp a number to [min, max]. Moved from parsers/project-tree.ts (T071 Phase 1). */
export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}
