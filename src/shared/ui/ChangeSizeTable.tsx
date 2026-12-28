import { Fragment, type ReactNode } from "react";
import {
  changeSizeNote,
  formatCharacterDelta,
  formatCount,
  formatDeltaCompact,
  type ChangeSizeBreakdown,
  type ChangeSizeCounts,
} from "../changeSize";

function Row({
  label,
  counts,
  showLines,
  className,
  title,
}: {
  label: ReactNode;
  counts: ChangeSizeCounts;
  showLines: boolean;
  className?: string;
  title?: string;
}) {
  return (
    <tr className={className}>
      <th scope="row" title={title}>
        {label}
      </th>
      <td>{formatCount(counts.files)}</td>
      {showLines ? <td>{formatDeltaCompact(counts.linesAdded, counts.linesRemoved)}</td> : null}
      <td>{formatCharacterDelta(counts)}</td>
    </tr>
  );
}

export function ChangeSizeTable({
  size,
  caption,
  expandedCategories,
  onToggleCategory,
  showLines = true,
}: {
  size: ChangeSizeBreakdown;
  caption: string;
  expandedCategories: ReadonlySet<string>;
  onToggleCategory: (id: string) => void;
  showLines?: boolean;
}) {
  const headline = size.categories.filter((category) => category.headline);
  const excluded = size.categories.filter((category) => !category.headline);
  const note = changeSizeNote(size);
  const body = (category: ChangeSizeBreakdown["categories"][number]) => {
    const expandable = category.languages.length > 1;
    const expanded = expandable && expandedCategories.has(category.id);
    const single = category.languages.length === 1 ? category.languages[0].language : null;
    const label = expandable ? (
      <button
        type="button"
        className="change-size-category-toggle"
        aria-expanded={expanded}
        onClick={() => onToggleCategory(category.id)}
      >
        <span>{category.label}</span>
      </button>
    ) : (
      `${category.label}${single ? ` · ${single}` : ""}`
    );
    return (
      <Fragment key={category.id}>
        <Row
          label={label}
          counts={category}
          showLines={showLines}
          className={`change-size-category${category.id === "production" ? " change-size-production" : ""}`}
        />
        {expanded
          ? category.languages.map((language) => (
              <Row
                key={language.language}
                label={language.language}
                counts={language}
                showLines={showLines}
                className="change-size-language"
              />
            ))
          : null}
      </Fragment>
    );
  };
  return (
    <div className="change-size">
      <table className="change-size-table" aria-label={caption}>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Files</th>
            {showLines ? <th scope="col">Lines</th> : null}
            <th scope="col" title="Non-whitespace characters">
              Characters
            </th>
          </tr>
        </thead>
        <tbody>
          {headline.map(body)}
          <Row
            label="Total"
            counts={size.totals.headline}
            showLines={showLines}
            className="change-size-total"
            title="Excludes lockfiles and generated files"
          />
          {excluded.length ? (
            <>
              <tr className="change-size-divider">
                <th scope="colgroup" colSpan={showLines ? 4 : 3}>
                  Not in total
                </th>
              </tr>
              {excluded.map(body)}
            </>
          ) : null}
        </tbody>
      </table>
      {note && <p className="change-size-note">{note}</p>}
    </div>
  );
}
