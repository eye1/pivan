import { useEffect, useState } from "react";
import { getMemorySnapshot, type MemorySnapshot } from "../services/workspace";

const POLL_MS = 5_000;

function formatMb(kb: number): string {
  if (!Number.isFinite(kb) || kb <= 0) return "—";
  const mb = kb / 1024;
  return mb >= 100 ? `${Math.round(mb)}M` : `${mb.toFixed(0)}M`;
}

function bucketLine(label: string, bucket: MemorySnapshot["webContent"]): string {
  return `${label}: ${formatMb(bucket.totalRssKb)} RSS across ${bucket.count} process${bucket.count === 1 ? "" : "es"}; largest ${formatMb(bucket.largestRssKb)}`;
}

function tooltip(snapshot: MemorySnapshot): string {
  return [
    `RepoHub backend: ${formatMb(snapshot.appRssKb)} RSS (pid ${snapshot.appPid})`,
    bucketLine("WebContent", snapshot.webContent),
    bucketLine("WebKit GPU", snapshot.webKitGpu),
    bucketLine("WebKit Networking", snapshot.webKitNetworking),
    bucketLine("Direct Pi children", snapshot.directPiChildren),
    `Defunct direct Pi children: ${snapshot.defunctDirectPiChildren}`,
    bucketLine("Other direct children", snapshot.otherDirectChildren),
    `Process-tree total: ${formatMb(snapshot.processTreeTotalRssKb)} RSS`,
    `Badge: backend + largest WebContent candidate = ${formatMb(snapshot.totalRssKb)} RSS`,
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
      Mem {snapshot ? formatMb(snapshot.totalRssKb) : "—"}
    </span>
  );
}
