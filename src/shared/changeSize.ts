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

export type ChangeSizeBreakdown = {
  truncated: boolean;
  totals: { headline: ChangeSizeCounts; all: ChangeSizeCounts };
  categories: ChangeSizeCategory[];
};

export type ChangeSize = ChangeSizeBreakdown & {
  schemaVersion: 1;
  baseCommit: string;
  mergeCommit: string | null;
  rulesSource: string;
  rulesVersion: string;
  fallback: { used: boolean; reason: string | null };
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

function parseChangeSize(value: unknown): ChangeSize | null {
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

const CATEGORY_ORDER = [
  "production",
  "test",
  "supporting",
  "docs",
  "release-notes",
  "shipped-guidance",
  "generated",
];

function emptyCounts(): ChangeSizeCounts {
  return { files: 0, linesAdded: 0, linesRemoved: 0, charsAdded: 0, charsRemoved: 0 };
}

function addCounts(target: ChangeSizeCounts, counts: ChangeSizeCounts) {
  target.files += counts.files;
  target.linesAdded += counts.linesAdded;
  target.linesRemoved += counts.linesRemoved;
  target.charsAdded += counts.charsAdded;
  target.charsRemoved += counts.charsRemoved;
}

export function sumChangeSizes(sizes: readonly ChangeSizeBreakdown[]): ChangeSizeBreakdown {
  const totals = { headline: emptyCounts(), all: emptyCounts() };
  const byCategory = new Map<string, ChangeSizeCategory>();
  const byLanguage = new Map<string, Map<string, ChangeSizeLanguage>>();
  for (const size of sizes) {
    addCounts(totals.headline, size.totals.headline);
    addCounts(totals.all, size.totals.all);
    for (const { id, label, headline, languages, ...counts } of size.categories) {
      let category = byCategory.get(id);
      if (!category) {
        category = { id, label, headline, ...emptyCounts(), languages: [] };
        byCategory.set(id, category);
      }
      addCounts(category, counts);
      const languageMap = byLanguage.get(id) ?? new Map<string, ChangeSizeLanguage>();
      byLanguage.set(id, languageMap);
      for (const counts of languages) {
        let language = languageMap.get(counts.language);
        if (!language) {
          language = { language: counts.language, ...emptyCounts() };
          languageMap.set(counts.language, language);
          category.languages.push(language);
        }
        addCounts(language, counts);
      }
    }
  }
  const order = (id: string) =>
    CATEGORY_ORDER.includes(id) ? CATEGORY_ORDER.indexOf(id) : CATEGORY_ORDER.length;
  const categories = [...byCategory.values()].sort((a, b) => order(a.id) - order(b.id));
  for (const category of categories) {
    category.languages.sort((a, b) =>
      a.language < b.language ? -1 : a.language > b.language ? 1 : 0,
    );
  }
  return { totals, categories, truncated: sizes.some((size) => size.truncated) };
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

export function changeSizeNote(size: ChangeSize | ChangeSizeBreakdown): string {
  const incomplete = size.truncated ? "Very large change: figures are incomplete." : null;
  if (!("rulesSource" in size)) return incomplete ?? "";
  const rules =
    size.rulesSource === "default" ? "Default rules" : `Repo rules ${size.rulesVersion}`;
  return [
    size.fallback.used
      ? `${rules} · fell back to defaults: ${size.fallback.reason ?? "unknown reason"}`
      : size.rulesSource === "default"
        ? null
        : rules,
    incomplete,
    size.renameCount ? `${formatCount(size.renameCount)} renamed, counted once.` : null,
    size.binaryFiles ? `${formatCount(size.binaryFiles)} binary, files only.` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
