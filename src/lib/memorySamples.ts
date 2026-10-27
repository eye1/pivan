import type { MemorySnapshot } from "../shared/diagnostics";

/** Shares completed observations from the existing collector; no second poller. */
const listeners = new Set<(snapshot: MemorySnapshot) => void>();
export function subscribeMemorySamples(listener: (snapshot: MemorySnapshot) => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function publishMemorySample(snapshot: MemorySnapshot) {
  listeners.forEach((listener) => listener(snapshot));
}
