import { useMemo, type ReactNode, type RefObject } from "react";
import type { OpenTab } from "../editorTabs";
import type { ParsedTraceDocument, ParsedTraceEntry } from "../taskArtifacts";
import { buildNewestFirstTraceEntries, parseTraceEntryHeading } from "../documents/trace-parser";
import { MarkdownContent } from "../../sharedComponents";

// TraceEntryCard

function TraceEntryCard({
  tab,
  entry,
  isLatest,
  entryLabel,
  showEntryLabels,
  action,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  entry: ParsedTraceEntry;
  isLatest: boolean;
  entryLabel: string;
  showEntryLabels: boolean;
  action?: ReactNode;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  const parsedHeading = parseTraceEntryHeading(entry.heading);
  return (
    <article className="trace-entry-card">
      <div className="trace-entry-header">
        <div>
          {showEntryLabels ? (
            <div className="trace-entry-eyebrow">{isLatest ? "Latest entry" : entryLabel}</div>
          ) : null}
          {parsedHeading.timestamp ? (
            <div className="trace-entry-timestamp">{parsedHeading.timestamp}</div>
          ) : null}
          {parsedHeading.note ? (
            <div className="trace-entry-title">{parsedHeading.note}</div>
          ) : null}
        </div>
        {action}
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
  className,
  overviewLabel = "Trace",
  entryLabel = "Trace entry",
  showEntryLabels = true,
  renderEntryAction,
}: {
  tab: OpenTab;
  document: ParsedTraceDocument;
  onOpenMarkdownLink: (href: string | undefined) => void;
  scrollRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  overviewLabel?: string;
  entryLabel?: string;
  showEntryLabels?: boolean;
  renderEntryAction?: (entry: ParsedTraceEntry) => ReactNode;
}) {
  const entries = useMemo(() => buildNewestFirstTraceEntries(document.entries), [document.entries]);
  return (
    <div
      className={["markdown-preview", "trace-structured-preview", className]
        .filter(Boolean)
        .join(" ")}
      ref={scrollRef}
    >
      <section className="trace-overview-bar">
        <span className="checklist-overview-chip">
          <span className="checklist-overview-label">{overviewLabel}</span>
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
            entryLabel={entryLabel}
            showEntryLabels={showEntryLabels}
            action={renderEntryAction?.(entry)}
            onOpenMarkdownLink={onOpenMarkdownLink}
          />
        ))}
      </section>
    </div>
  );
}
