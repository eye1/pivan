export const TURN_DONE_GIT_SYNC_RETRY_DELAY_MS = 150;
export const PI_RPC_IDLE_SETTLE_GRACE_MS = 5_000;

export function compactionLabel(reason: string): string {
  if (reason === "manual") return "Compacting context...";
  if (reason === "overflow") return "Context overflow detected, Auto-compacting...";
  return "Auto-compacting...";
}

export function shouldHandlePiRpcSessionEvent({
  cancelled,
  payloadSessionId,
  activeSessionId,
}: {
  cancelled: boolean;
  payloadSessionId: string;
  activeSessionId: string;
}): boolean {
  return !cancelled && payloadSessionId === activeSessionId;
}

export function resolvePiRpcCockpitSessionId({
  cockpitSessionId,
  payloadCockpitSessionId,
}: {
  cockpitSessionId: number | null;
  payloadCockpitSessionId?: number;
}): number | null {
  if (cockpitSessionId === null) return null;
  if (payloadCockpitSessionId !== undefined && payloadCockpitSessionId !== cockpitSessionId) {
    return null;
  }
  return cockpitSessionId;
}

export function piRpcDiffRecordSessionId(cockpitSessionId: number | null): number {
  return cockpitSessionId ?? -1;
}
