export type ChangeSizeCounts = {
  files: number;
  linesAdded: number;
  linesRemoved: number;
  charsAdded: number;
  charsRemoved: number;
};

type ChangeSizeLanguage = ChangeSizeCounts & { language: string };

type ChangeSizeCategory = ChangeSizeCounts & {
  id: string;
  label: string;
  headline: boolean;
  languages: ChangeSizeLanguage[];
};

export type ChangeSize = {
  schemaVersion: 1;
  baseCommit: string;
  mergeCommit: string | null;
  rulesSource: string;
  rulesVersion: string;
  fallback: { used: boolean; reason: string | null };
  truncated: boolean;
  totals: { headline: ChangeSizeCounts; all: ChangeSizeCounts };
  categories: ChangeSizeCategory[];
  renameCount: number;
  binaryFiles: number;
};

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("object");
  return value as Record<string, unknown>;
}

function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error("string");
  return value;
}

function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) throw new Error("number");
  return value;
}

function counts(raw: unknown): ChangeSizeCounts {
  const entry = object(raw);
  return {
    ...entry,
    files: count(entry.files),
    linesAdded: count(entry.linesAdded),
    linesRemoved: count(entry.linesRemoved),
    charsAdded: count(entry.charsAdded),
    charsRemoved: count(entry.charsRemoved),
  };
}

export function parseChangeSize(value: unknown): ChangeSize | null {
  try {
    const item = object(value);
    if (item.schemaVersion !== 1 || !Array.isArray(item.categories)) return null;
    const totals = object(item.totals);
    const fallback = object(item.fallback);
    const mergeCommit = item.mergeCommit ?? null;
    if (mergeCommit !== null && typeof mergeCommit !== "string") return null;
    return {
      ...item,
      schemaVersion: 1,
      baseCommit: text(item.baseCommit),
      mergeCommit,
      rulesSource: text(item.rulesSource),
      rulesVersion: text(item.rulesVersion),
      fallback: {
        ...fallback,
        used: fallback.used === true,
        reason: typeof fallback.reason === "string" ? fallback.reason : null,
      },
      truncated: item.truncated === true,
      totals: { ...totals, headline: counts(totals.headline), all: counts(totals.all) },
      categories: item.categories.map((raw) => {
        const entry = object(raw);
        if (!Array.isArray(entry.languages)) throw new Error("languages");
        return {
          ...counts(entry),
          id: text(entry.id),
          label: text(entry.label),
          headline: entry.headline !== false,
          languages: entry.languages.map((language) => ({
            ...counts(language),
            language: text(object(language).language),
          })),
        };
      }),
      renameCount: count(item.renameCount ?? 0),
      binaryFiles: count(item.binaryFiles ?? 0),
    };
  } catch {
    return null;
  }
}

export function parseRecordedChangeSize(
  value: unknown,
): (ChangeSize & { measuredAt: string }) | undefined {
  const parsed = parseChangeSize(value);
  const measuredAt = (value as { measuredAt?: unknown } | null)?.measuredAt;
  return parsed && typeof measuredAt === "string" ? { ...parsed, measuredAt } : undefined;
}

const NUMBER = new Intl.NumberFormat("en-US");
const THOUSANDS = new Intl.NumberFormat("en-US", {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function formatCount(value: number): string {
  return NUMBER.format(value);
}

export function formatDelta(added: number, removed: number): string {
  return `+${NUMBER.format(added)} / −${NUMBER.format(removed)}`;
}

export function formatDeltaCompact(added: number, removed: number): string {
  return `+${NUMBER.format(added)}/−${NUMBER.format(removed)}`;
}

export function formatCompactCount(count: number): string {
  return count < 1_000 ? formatCount(count) : `${THOUSANDS.format(count / 1_000)}k`;
}

export function formatCharacterDelta({ charsAdded, charsRemoved }: ChangeSizeCounts): string {
  return `+${formatCompactCount(charsAdded)} / −${formatCompactCount(charsRemoved)}`;
}

export function changeSizeNote(size: ChangeSize): string {
  const rules =
    size.rulesSource === "default" ? "Default rules" : `Repo rules ${size.rulesVersion}`;
  return [
    size.fallback.used
      ? `${rules} · fell back to defaults: ${size.fallback.reason ?? "unknown reason"}`
      : rules,
    size.truncated ? "Very large change: figures are incomplete." : null,
    size.renameCount ? `${formatCount(size.renameCount)} renamed, counted once.` : null,
    size.binaryFiles ? `${formatCount(size.binaryFiles)} binary, files only.` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
