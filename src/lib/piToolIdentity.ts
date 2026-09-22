import type { PiRpcActivityEntry } from "../shared/piActivity";

/** Retained compact identity stays authoritative even after detail hydration. */
export function toolKeyFromCompact(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): string {
  return entry.toolUseId ?? entry.id.replace(/^tool-(use|result):/, "");
}
