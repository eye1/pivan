import { useMemo } from "react";
import type { OpenTab, ParsedTraceDocument, ParsedTraceEntry } from "./types";
import { buildNewestFirstTraceEntries, parseTraceEntryHeading } from "./parsers";
import { MarkdownContent } from "./components";

// ---------------------------------------------------------------------------
// TraceEntryCard
// ---------------------------------------------------------------------------

export function TraceEntryCard({
  tab,
  entry,
  isLatest,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  entry: ParsedTraceEntry;
  isLatest: boolean;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const parsedHeading = parseTraceEntryHeading(entry.heading);
  return (
    <article className="trace-entry-card">
      <div className="trace-entry-header">
        <div>
          <div className="trace-entry-eyebrow">{isLatest ? "Latest entry" : "Trace entry"}</div>
          {parsedHeading.timestamp ? <div className="trace-entry-timestamp">{parsedHeading.timestamp}</div> : null}
          <div className="trace-entry-title">{parsedHeading.note}</div>
        </div>
      </div>
      {entry.body.trim() ? <MarkdownContent tab={tab} content={entry.body} onOpenMarkdownLink={onOpenMarkdownLink} /> : null}
    </article>
  );
}

// ---------------------------------------------------------------------------
// TracePreviewPane
// ---------------------------------------------------------------------------

export function TracePreviewPane({
  tab,
  document,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  document: ParsedTraceDocument;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const entries = useMemo(() => buildNewestFirstTraceEntries(document.entries), [document.entries]);
  return (
    <div className="markdown-preview trace-structured-preview">
      <section className="trace-overview-bar">
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">Trace</span>
          <span className="checklist-overview-value">Newest first</span>
        </span>
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">Entries</span>
          <span className="checklist-overview-value">{entries.length}</span>
        </span>
      </section>
      {document.intro.trim() ? (
        <section className="checklist-panel checklist-markdown-panel">
          <div className="checklist-panel-title">Overview</div>
          <MarkdownContent tab={tab} content={document.intro} onOpenMarkdownLink={onOpenMarkdownLink} />
        </section>
      ) : null}
      <section className="trace-entry-list">
        {entries.map((entry, index) => (
          <TraceEntryCard key={`${entry.heading}-${index}`} tab={tab} entry={entry} isLatest={index === 0} onOpenMarkdownLink={onOpenMarkdownLink} />
        ))}
      </section>
    </div>
  );
}
