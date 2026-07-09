import { useEffect, useState } from "react";
import { getMemorySnapshot, type MemorySnapshot } from "../services/workspace";

const POLL_MS = 5_000;

function formatMb(kb: number | null | undefined): string {
  if (!Number.isFinite(kb) || (kb ?? 0) <= 0) return "—";
  const mb = (kb ?? 0) / 1024;
  return mb >= 100 ? `${Math.round(mb)}M` : `${mb.toFixed(0)}M`;
}

function formatAge(ms: number | null): string {
  if (!Number.isFinite(ms) || ms === null || ms < 0) return "fresh";
  if (ms < 1_000) return "fresh";
  return `${Math.round(ms / 1_000)}s old`;
}

function rssBucketLine(label: string, bucket: MemorySnapshot["webContent"]): string {
  return `${label}: ${formatMb(bucket.totalRssKb)} RSS across ${bucket.count} process${bucket.count === 1 ? "" : "es"}; largest ${formatMb(bucket.largestRssKb)}`;
}

function footprintBucketLine(label: string, bucket: MemorySnapshot["webContentFootprint"]): string {
  return `${label}: ${formatMb(bucket.totalKb)} footprint across ${bucket.count} process${bucket.count === 1 ? "" : "es"}; largest ${formatMb(bucket.largestKb)}`;
}

function hasFootprint(snapshot: MemorySnapshot): boolean {
  return snapshot.footprintStatus === "available" && (snapshot.footprintTotalKb ?? 0) > 0;
}

function primaryLabel(snapshot: MemorySnapshot): string {
  if (hasFootprint(snapshot)) {
    return `Mem ${formatMb(snapshot.footprintTotalKb)} footprint`;
  }
  return `Mem ${formatMb(snapshot.totalRssKb)} RSS`;
}

function footprintStatusLine(snapshot: MemorySnapshot): string {
  if (hasFootprint(snapshot)) {
    return `Physical footprint total: ${formatMb(snapshot.footprintTotalKb)} (${formatAge(snapshot.footprintAgeMs)}, collection ${snapshot.footprintDurationMs ?? "—"} ms)`;
  }
  const reason = snapshot.footprintError ? ` — ${snapshot.footprintError}` : "";
  return `Physical footprint unavailable (${snapshot.footprintStatus || "unknown"}${reason}); primary value is RSS fallback.`;
}

function tooltip(snapshot: MemorySnapshot): string {
  return [
    "Physical footprint (macOS)",
    footprintStatusLine(snapshot),
    `Pivan backend: ${formatMb(snapshot.appFootprintKb)} footprint (pid ${snapshot.appPid})`,
    footprintBucketLine("WebContent", snapshot.webContentFootprint),
    footprintBucketLine("WebKit GPU", snapshot.webKitGpuFootprint),
    footprintBucketLine("WebKit Networking", snapshot.webKitNetworkingFootprint),
    "",
    "RSS diagnostics",
    `Pivan backend: ${formatMb(snapshot.appRssKb)} RSS (pid ${snapshot.appPid})`,
    rssBucketLine("WebContent", snapshot.webContent),
    rssBucketLine("WebKit GPU", snapshot.webKitGpu),
    rssBucketLine("WebKit Networking", snapshot.webKitNetworking),
    `Badge-equivalent RSS fallback: backend + largest WebContent = ${formatMb(snapshot.totalRssKb)} RSS`,
    `Process-tree total: ${formatMb(snapshot.processTreeTotalRssKb)} RSS`,
    "",
    "Live child processes",
    rssBucketLine("Direct Pi children", snapshot.directPiChildren),
    `Defunct direct Pi children: ${snapshot.defunctDirectPiChildren}`,
    rssBucketLine("Other direct children", snapshot.otherDirectChildren),
  ].join("\n");
}

export function MemoryIndicator() {
  const [snapshot, setSnapshot] = useState<MemorySnapshot | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;

    const refresh = () => {
      void getMemorySnapshot()
        .then((next) => {
          if (cancelled) return;
          setSnapshot(next);
          setFailed(false);
        })
        .catch(() => {
          if (!cancelled) setFailed(true);
        });
    };

    refresh();
    timer = window.setInterval(refresh, POLL_MS);
    return () => {
      cancelled = true;
      if (timer !== null) window.clearInterval(timer);
    };
  }, []);

  if (failed && !snapshot) {
    return (
      <span className="memory-indicator memory-indicator-error" title="Memory snapshot unavailable">
        Mem —
      </span>
    );
  }

  return (
    <span
      className="memory-indicator"
      title={snapshot ? tooltip(snapshot) : "Loading memory snapshot…"}
    >
      {snapshot ? primaryLabel(snapshot) : "Mem —"}
    </span>
  );
}
