import type { RecoveryEffectsFence } from "../services/frontendRecovery";

/** Current-document attachment provenance; contains IDs only, never histories or callbacks. */
const fences = new Map<string, RecoveryEffectsFence>();
export const recoveredEffectsFence = (id: string) => fences.get(id);
export const retainRecoveryEffectsFence = (id: string, fence: RecoveryEffectsFence) => {
  fences.set(id, fence);
};
const recovered = new Set<string>();
export const isRecoveredSession = (id: string) => recovered.has(id);
export const markRecoveredSession = (id: string) => {
  recovered.add(id);
};
export const forgetRecoveredSession = (id: string) => {
  recovered.delete(id);
  fences.delete(id);
};
export const clearRecoveredSessions = () => {
  recovered.clear();
  fences.clear();
};
export const recoveredSessionIds = () => recovered.values();
