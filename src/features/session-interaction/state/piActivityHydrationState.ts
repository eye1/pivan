import type { PayloadAction } from "@reduxjs/toolkit";
import type { PiRpcActivityEntry, PiRpcHydratableActivityEntry } from "../../../shared/piActivity";
import { normalizeToolDurationMs } from "../../../shared/piRpcActivityLog";
import type { PiRpcState } from "./piRpcSlice";

type Target = { sessionId: string; compactId: string; consumerId?: string };
type Compact = Extract<PiRpcActivityEntry, { type: "compact" }>;

function find(state: PiRpcState, target: Target): Compact | undefined {
  return state.sessions[target.sessionId]?.activityLog.find(
    (entry): entry is Compact => entry.type === "compact" && entry.id === target.compactId,
  );
}

export function startCompactHydration(
  state: PiRpcState,
  action: PayloadAction<Target & { requestId?: string }>,
) {
  const entry = find(state, action.payload);
  if (!entry) return;
  const consumer = action.payload.consumerId ?? "session";
  entry.hydrateConsumers = [...new Set([...(entry.hydrateConsumers ?? []), consumer])];
  if (entry.hydrateStatus === "loaded" || entry.hydrateStatus === "loading") return;
  entry.hydrateRequestId = action.payload.requestId;
  entry.hydrateStatus = "loading";
  entry.hydrateError = undefined;
}

export function succeedCompactHydration(
  state: PiRpcState,
  action: PayloadAction<Target & { requestId?: string; entry: PiRpcHydratableActivityEntry }>,
) {
  const entry = find(state, action.payload);
  const hydrated = action.payload.entry;
  if (
    !entry ||
    entry.hydrateStatus !== "loading" ||
    entry.hydrateRequestId !== action.payload.requestId
  )
    return;
  entry.hydrateStatus = "loaded";
  entry.hydrateError = undefined;
  entry.hydratedEntry = hydrated;
  if (
    hydrated.type === "tool-result" &&
    hydrated.durationBasis === "native-execution" &&
    normalizeToolDurationMs(hydrated.durationMs) !== null &&
    (entry.durationBasis !== "native-execution" ||
      normalizeToolDurationMs(entry.durationMs) === null)
  ) {
    entry.durationMs = hydrated.durationMs;
    entry.durationBasis = "native-execution";
  }
}

export function releaseCompactHydration(state: PiRpcState, action: PayloadAction<Target>) {
  const entry = find(state, action.payload);
  if (!entry) return;
  const consumer = action.payload.consumerId ?? "session";
  if (entry.hydrateConsumers && !entry.hydrateConsumers.includes(consumer)) return;
  entry.hydrateConsumers = entry.hydrateConsumers?.filter((owner) => owner !== consumer);
  if (
    entry.hydrateConsumers?.length &&
    entry.hydrateRequestId === consumer &&
    entry.hydrateStatus === "loading"
  ) {
    entry.hydrateRequestId = undefined;
    entry.hydrateStatus = "error";
    entry.hydrateError = "Original output request was released. Retry to load it again.";
  }
  if (entry.hydrateConsumers?.length) return;
  entry.hydrateStatus = undefined;
  entry.hydrateError = undefined;
  entry.hydratedEntry = undefined;
  entry.hydrateRequestId = undefined;
  entry.hydrateConsumers = undefined;
}

export function failCompactHydration(
  state: PiRpcState,
  action: PayloadAction<Target & { requestId?: string; error: string }>,
) {
  const entry = find(state, action.payload);
  if (
    !entry ||
    entry.hydrateStatus !== "loading" ||
    entry.hydrateRequestId !== action.payload.requestId
  )
    return;
  entry.hydrateStatus = "error";
  entry.hydrateError = action.payload.error;
}
