import { buildDiffRows, rowsWithContext, type DiffRow } from "./diffRows";

type Limits = { maxBytes?: number; maxEntries?: number; maxEntryBytes?: number };
type CachedRows = {
  rows: readonly DiffRow[];
  status: "hit" | "miss" | "bypass";
  estimatedBytes: number;
  entries: number;
  evictions: number;
};

type Entry = {
  original: string;
  modified: string;
  context: number;
  rows: readonly DiffRow[];
  bytes: number;
};

/** Pure calculated rows, never observations, DOM or read authority. */
export function createDiffRowCache({
  maxBytes = 8 * 1024 * 1024,
  maxEntries = 8,
  maxEntryBytes = 4 * 1024 * 1024,
}: Limits = {}) {
  const recent: Entry[] = [];
  let estimatedBytes = 0;
  return {
    get(original: string, modified: string, context: number): CachedRows {
      const index = recent.findIndex(
        (entry) =>
          entry.original === original && entry.modified === modified && entry.context === context,
      );
      if (index >= 0) {
        const [entry] = recent.splice(index, 1);
        recent.push(entry);
        return {
          rows: entry.rows,
          status: "hit",
          estimatedBytes,
          entries: recent.length,
          evictions: 0,
        };
      }
      const rows = Object.freeze(
        rowsWithContext(buildDiffRows(original, modified), context).map((row) =>
          Object.freeze(row),
        ),
      );
      // Conservative UTF-16 allocation estimate, including duplicated row text,
      // row objects/array slots and entry bookkeeping; not a heap measurement.
      const bytes =
        512 +
        2 * (original.length + modified.length) +
        rows.reduce((total, row) => total + 160 + 2 * (row.oldText.length + row.newText.length), 0);
      let evictions = 0;
      const bypass = bytes > Math.min(maxBytes, maxEntryBytes) || maxEntries < 1;
      if (!bypass) {
        while (recent.length >= maxEntries || estimatedBytes + bytes > maxBytes) {
          estimatedBytes -= recent.shift()!.bytes;
          evictions += 1;
        }
        recent.push({ original, modified, context, rows, bytes });
        estimatedBytes += bytes;
      }
      return {
        rows,
        status: bypass ? "bypass" : "miss",
        estimatedBytes,
        entries: recent.length,
        evictions,
      };
    },
  };
}
