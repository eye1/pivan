import type {
  PiRpcActivityEntry,
  PiRpcActivityHydrateRef,
  PiRpcHydratableActivityEntry,
} from "../../../shared/piActivity";
import { restoreHydrateRefsFromDurableActivity } from "../../../shared/piRpcActivityLog";

type History = { sessionPath: string; entries: PiRpcActivityEntry[] };

/** Recover the durable reference before expansion; Redux still owns stale/release settlement. */
export async function hydrateCompactActivity(
  input: { compactId: string; activityLog: PiRpcActivityEntry[]; sessionPath: string | null },
  ports: {
    loadHistory: (path: string) => Promise<History>;
    restoreReferences: (history: History) => void;
    hydrate: (
      ref: PiRpcActivityHydrateRef,
      originalType: string,
    ) => Promise<{ entry: PiRpcHydratableActivityEntry }>;
  },
): Promise<PiRpcHydratableActivityEntry> {
  const compact = input.activityLog.find(
    (entry) => entry.type === "compact" && entry.id === input.compactId,
  );
  if (!compact || compact.type !== "compact")
    throw new Error("Compact activity entry is unavailable.");
  let ref = compact.hydrateRef;
  if (!ref && input.sessionPath) {
    const history = await ports.loadHistory(input.sessionPath);
    const restored = restoreHydrateRefsFromDurableActivity(input.activityLog, history.entries);
    ports.restoreReferences(history);
    const entry = restored.find((item) => item.type === "compact" && item.id === input.compactId);
    ref = entry?.type === "compact" ? entry.hydrateRef : undefined;
  }
  if (!ref)
    throw new Error("No durable AI session reference was available for this compact entry.");
  return (await ports.hydrate(ref, compact.originalType)).entry;
}
