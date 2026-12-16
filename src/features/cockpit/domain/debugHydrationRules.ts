import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { isHydratableActivityType } from "../../../shared/piRpcActivityLog";

type Compact = Extract<PiRpcActivityEntry, { type: "compact" }>;

type Session = {
  activeSessionPath?: string | null;
  activityLog: PiRpcActivityEntry[];
  connectionGeneration?: number;
  activityGeneration?: number;
  contextGeneration?: number;
};

export function findDebugCompact(log: PiRpcActivityEntry[] | undefined, id: string) {
  return log?.find((entry): entry is Compact => entry.type === "compact" && entry.id === id);
}

export function eligibleDebugHydration({
  sessionId,
  liveSessionId,
  session,
  sessionPath,
  activeScope,
  scope,
  compactIds,
  compactId,
  hasLease,
}: {
  sessionId: string | null;
  liveSessionId: string | null;
  session: Session | undefined;
  sessionPath: string | null;
  activeScope: string | null;
  scope: string;
  compactIds: readonly string[];
  compactId: string;
  hasLease: boolean;
}) {
  if (
    !sessionId ||
    activeScope !== scope ||
    !compactIds.includes(compactId) ||
    liveSessionId !== sessionId ||
    !session ||
    (session.activeSessionPath ?? null) !== sessionPath
  )
    return null;
  const compact = findDebugCompact(session.activityLog, compactId);
  if (!compact || !isHydratableActivityType(compact.originalType)) return null;
  if (!compact.hydrateRef && !sessionPath) return null;
  if (compact.hydrateRef && sessionPath && compact.hydrateRef.sessionPath !== sessionPath)
    return null;
  if (hasLease && compact.hydrateStatus === "loading") return null;
  return { sessionId, session, compact };
}

export function isDebugHydrationCurrent(
  request: Pick<Session, "connectionGeneration" | "activityGeneration" | "contextGeneration"> & {
    scope: string;
    sessionId: string;
    selection: object | null;
    sessionPath: string | null;
    requestId: string;
  },
  current: {
    scope: string | null;
    ownsLease: boolean;
    sessionId: string | null;
    selection: object | null;
    session: Session | undefined;
    compact: Compact | undefined;
  },
): boolean {
  const live = current.session;
  return (
    current.scope === request.scope &&
    current.ownsLease &&
    current.sessionId === request.sessionId &&
    current.selection === request.selection &&
    (live?.activeSessionPath ?? null) === request.sessionPath &&
    live?.connectionGeneration === request.connectionGeneration &&
    live?.activityGeneration === request.activityGeneration &&
    live?.contextGeneration === request.contextGeneration &&
    current.compact?.hydrateRequestId === request.requestId &&
    current.compact.hydrateStatus === "loading"
  );
}
