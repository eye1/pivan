import type { MemorySnapshot } from "../services/workspace";

interface MemoryDisplay {
  metric: "footprint" | "rss";
  backendKb: number;
  frontendKb: number;
  totalKb: number;
}

function measurement(
  metric: MemoryDisplay["metric"],
  backendKb: number | null | undefined,
  frontendKb: number,
): MemoryDisplay | null {
  if (
    backendKb == null ||
    !Number.isFinite(backendKb) ||
    backendKb < 0 ||
    !Number.isFinite(frontendKb) ||
    frontendKb < 0
  )
    return null;
  const totalKb = backendKb + frontendKb;
  return Number.isFinite(totalKb) && totalKb > 0
    ? { metric, backendKb, frontendKb, totalKb }
    : null;
}

/** Keep the same backend + all current WebContent boundary for both metrics. */
export function selectMemoryDisplay(snapshot: MemorySnapshot): MemoryDisplay | null {
  const primaryStatus = snapshot.primaryFootprintStatus ?? snapshot.footprintStatus;
  const footprint =
    primaryStatus === "available" && snapshot.webContentFootprint.count === snapshot.webContentCount
      ? measurement("footprint", snapshot.appFootprintKb, snapshot.webContentFootprint.totalKb)
      : null;
  // totalRssKb is a legacy backend + largest-WebContent total, not this scope.
  return footprint ?? measurement("rss", snapshot.appRssKb, snapshot.webContentTotalRssKb);
}
