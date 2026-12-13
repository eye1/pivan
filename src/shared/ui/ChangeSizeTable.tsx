import { Fragment } from "react";
import {
  changeSizeNote,
  formatCharacterDelta,
  formatCount,
  formatDeltaCompact,
  type ChangeSize,
  type ChangeSizeCounts,
} from "../changeSize";

function Row({
  label,
  counts,
  showLines,
  className,
  title,
}: {
  label: string;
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
  showLines = true,
}: {
  size: ChangeSize;
  caption: string;
  showLines?: boolean;
}) {
  const headline = size.categories.filter((category) => category.headline);
  const excluded = size.categories.filter((category) => !category.headline);
  const body = (category: ChangeSize["categories"][number]) => (
    <Fragment key={category.id}>
      {category.languages.length > 1 ? (
        <>
          <Row
            label={category.label}
            counts={category}
            showLines={showLines}
            className="change-size-category"
          />
          {category.languages.map((language) => (
            <Row
              key={language.language}
              label={language.language}
              counts={language}
              showLines={showLines}
              className="change-size-language"
            />
          ))}
        </>
      ) : (
        <Row
          label={`${category.label}${category.languages[0] ? ` · ${category.languages[0].language}` : ""}`}
          counts={category}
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
      <p className="change-size-note">{changeSizeNote(size)}</p>
    </div>
  );
}
