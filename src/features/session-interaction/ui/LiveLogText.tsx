import { useMemo } from "react";
import { liveLogReferences } from "../domain/liveLogReferences";
import { useLiveLogLinks } from "../hooks/useLiveLogLinks";
import "./LiveLogText.css";

export function LiveLogText({
  text,
  complete = true,
  lineOffset,
}: {
  text: string;
  complete?: boolean;
  lineOffset?: number;
}) {
  const { workspace, open } = useLiveLogLinks();
  const rows = useMemo(
    () =>
      (lineOffset === undefined ? [text] : (text.match(/[^\n]*\n|[^\n]+$/g) ?? [])).map((row) => ({
        text: row,
        references: liveLogReferences(row, workspace, undefined, complete),
      })),
    [text, workspace, complete, lineOffset],
  );
  return (
    <>
      {rows.map((row, index) => {
        const parts = [];
        let offset = 0;
        for (const reference of row.references) {
          parts.push(row.text.slice(offset, reference.start));
          parts.push(
            <button
              type="button"
              className="pi-live-log-link"
              key={reference.start}
              aria-label={`Open live log ${reference.path}`}
              onClick={() => open(reference.path)}
            >
              {row.text.slice(reference.start, reference.end)}
            </button>,
          );
          offset = reference.end;
        }
        parts.push(row.text.slice(offset));
        return lineOffset === undefined ? (
          <span key={index}>{parts}</span>
        ) : (
          <span key={lineOffset + index} data-output-line={lineOffset + index}>
            {parts}
          </span>
        );
      })}
    </>
  );
}
