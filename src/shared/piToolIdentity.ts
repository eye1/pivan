import type { PiRpcActivityEntry } from "./piActivity";

export function toolKeyFromCompact(
  entry: Extract<PiRpcActivityEntry, { type: "compact" }>,
): string {
  return entry.toolUseId ?? entry.id.replace(/^tool-(use|result):/, "");
}
