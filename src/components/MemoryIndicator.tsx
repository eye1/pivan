import { useEffect, useState } from "react";
import { getMemorySnapshot, type MemorySnapshot } from "../services/workspace";

const POLL_MS = 5_000;

function formatMb(kb: number): string {
  if (!Number.isFinite(kb) || kb <= 0) return "—";
  const mb = kb / 1024;
  return mb >= 100 ? `${Math.round(mb)}M` : `${mb.toFixed(0)}M`;
}

function tooltip(snapshot: MemorySnapshot): string {
  return [
    `RepoHub backend: ${formatMb(snapshot.appRssKb)} RSS (pid ${snapshot.appPid})`,
    `Largest WebContent candidate: ${formatMb(snapshot.webContentLargestRssKb)} RSS`,
    `All WebContent candidates: ${formatMb(snapshot.webContentTotalRssKb)} RSS across ${snapshot.webContentCount}`,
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
