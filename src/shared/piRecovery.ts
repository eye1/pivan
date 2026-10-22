/** Pre-attachment receipt identities. No acknowledgment, claim or execution authority. */
export interface RecoveryEffectsFence {
  publications: string[];
  ready: string[];
  unavailable?: boolean;
}
