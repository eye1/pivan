import type { MemorySnapshot } from "../../services/workspace";

export const footprintBucket = (count: number, totalKb: number, largestKb = totalKb) => ({
  count,
  totalKb,
  largestKb,
});
export function memorySnapshot(overrides: Partial<MemorySnapshot> = {}): MemorySnapshot {
  return {
    appPid: 1234,
    appIdentity: "1234:birth",
    attributionStatus: "verified",
    sampleId: `1234:${Date.now()}`,
    measuredAtMs: Date.now() - 750,
    webContentCount: 2,
    webContent: { count: 2 },
    webKitGpu: { count: 1 },
    webKitNetworking: { count: 1 },
    directPiChildren: { count: 0 },
    defunctDirectPiChildren: 0,
    otherDirectChildren: { count: 0 },
    processes: {
      webContent: [],
      webKitGpu: [],
      webKitNetworking: [],
      directPiChildren: [],
      otherDirectChildren: [],
      defunctDirectChildren: [],
    },
    footprintStatus: "available",
    footprintError: null,
    footprintTotalKb: 96 * 1024,
    appFootprintKb: 32 * 1024,
    webContentFootprint: footprintBucket(2, 64 * 1024),
    webKitGpuFootprint: footprintBucket(1, 12 * 1024),
    webKitNetworkingFootprint: footprintBucket(1, 4 * 1024),
    footprintAgeMs: 750,
    footprintDurationMs: 4,
    primaryFootprintStatus: "available",
    primaryFootprintError: null,
    primaryFootprintDurationMs: 4,
    diagnosticFootprintStatus: "available",
    diagnosticFootprintError: null,
    diagnosticFootprintDurationMs: 4,
    ...overrides,
  };
}
