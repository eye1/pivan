import { Fragment } from "react";
import {
  formatCharacterDelta,
  formatCount,
  formatDeltaCompact,
  type ChangeSize,
  type ChangeSizeCounts,
} from "../changeSize";

function Row({
  label,
  counts,
  total,
  showLines,
  className,
  title,
}: {
  label: string;
  counts: ChangeSizeCounts;
  total?: ChangeSizeCounts;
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
      <td>{formatCharacterDelta(counts, total)}</td>
    </tr>
  );
}

function sourceNote(size: ChangeSize) {
  const rules =
    size.rulesSource === "default" ? "Default rules" : `Repo rules ${size.rulesVersion}`;
  return size.fallback.used
    ? `${rules} · fell back to defaults: ${size.fallback.reason ?? "unknown reason"}`
    : rules;
}

export function ChangeSizeTable({
  size,
  caption,
  showLines = true,
}: {
  size: ChangeSize;
  caption: string;
  showLines?: boolean;
}) {
  const notes = [
    size.truncated ? "Very large change: figures are incomplete." : null,
    size.renameCount ? `${formatCount(size.renameCount)} renamed, counted once.` : null,
    size.binaryFiles ? `${formatCount(size.binaryFiles)} binary, files only.` : null,
  ].filter(Boolean);
  const headline = size.categories.filter((category) => category.headline);
  const excluded = size.categories.filter((category) => !category.headline);
  const total = size.totals.headline;
  const body = (category: ChangeSize["categories"][number]) => (
    <Fragment key={category.id}>
      {category.languages.length > 1 ? (
        <>
          <Row
            label={category.label}
            counts={category}
            total={category.headline ? total : undefined}
            showLines={showLines}
            className="change-size-category"
          />
          {category.languages.map((language) => (
            <Row
              key={language.language}
              label={language.language}
              counts={language}
              total={category.headline ? total : undefined}
              showLines={showLines}
              className="change-size-language"
            />
          ))}
        </>
      ) : (
        <Row
          label={`${category.label}${category.languages[0] ? ` · ${category.languages[0].language}` : ""}`}
          counts={category}
          total={category.headline ? total : undefined}
          showLines={showLines}
          className="change-size-category"
        />
      )}
    </Fragment>
  );
  return (
    <div className="change-size">
      <table className="change-size-table" aria-label={caption}>
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Files</th>
            {showLines ? <th scope="col">Lines</th> : null}
            <th scope="col" title="Non-whitespace characters and share of the total">
              Characters
            </th>
          </tr>
        </thead>
        <tbody>
          {headline.map(body)}
          <Row
            label="Total"
            counts={total}
            total={total}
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
      <p className="change-size-note">{[sourceNote(size), ...notes].join(" · ")}</p>
    </div>
  );
}
