import { useMemo, type RefObject } from "react";
import type { OpenTab } from "../editorTabs";
import type { ParsedTraceDocument, ParsedTraceEntry } from "../taskArtifacts";
import { buildNewestFirstTraceEntries, parseTraceEntryHeading } from "../documents/trace-parser";
import { MarkdownContent } from "../../sharedComponents";

// TraceEntryCard

function TraceEntryCard({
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
          {parsedHeading.timestamp ? (
            <div className="trace-entry-timestamp">{parsedHeading.timestamp}</div>
          ) : null}
          {parsedHeading.note ? (
            <div className="trace-entry-title">{parsedHeading.note}</div>
          ) : null}
        </div>
      </div>
      {entry.body.trim() ? (
        <MarkdownContent tab={tab} content={entry.body} onOpenMarkdownLink={onOpenMarkdownLink} />
      ) : null}
    </article>
  );
}

// TracePreviewPane

export function TracePreviewPane({
  tab,
  document,
  onOpenMarkdownLink,
  scrollRef,
}: {
  tab: OpenTab;
  document: ParsedTraceDocument;
  onOpenMarkdownLink: (href: string | undefined) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
}) {
  const entries = useMemo(() => buildNewestFirstTraceEntries(document.entries), [document.entries]);
  return (
    <div className="markdown-preview trace-structured-preview" ref={scrollRef}>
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
          <MarkdownContent
            tab={tab}
            content={document.intro}
            onOpenMarkdownLink={onOpenMarkdownLink}
          />
        </section>
      ) : null}
      <section className="trace-entry-list">
        {entries.map((entry, index) => (
          <TraceEntryCard
            key={`${entry.heading}-${index}`}
            tab={tab}
            entry={entry}
            isLatest={index === 0}
            onOpenMarkdownLink={onOpenMarkdownLink}
          />
        ))}
      </section>
    </div>
  );
}
