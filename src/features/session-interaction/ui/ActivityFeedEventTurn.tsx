import { useId, useState, type ReactNode } from "react";
import type { PiSessionDeliveryEvent } from "../../../shared/piSessionDelivery";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { presentEventTurn } from "../model/sessionDeliveryPresentation";
import { PiInlineText, type PiMarkdownLinkHandler } from "./PiMarkdown";

export function ActivityFeedEventTurn({
  events,
  running,
  inlineReply,
  renderEntries,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  events: PiSessionDeliveryEvent[];
  running: boolean;
  inlineReply: string | null;
  renderEntries: (open: boolean) => ReactNode;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
}) {
  const [open, setOpen] = useState(false);
  const contentId = useId();
  const { tasks, badges } = presentEventTurn(events);
  return (
    <div className="pi-event-turn">
      <div className="pi-event-turn-header">
        <button
          className="pi-event-turn-toggle"
          type="button"
          aria-label={`Event work: ${tasks}`}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setOpen(!open)}
        >
          <span aria-hidden="true">{open ? "▾" : "▸"}</span>
          <strong>{tasks}</strong>
        </button>
        {badges.map((badge) => (
          <span key={badge} className={`pi-delivery-badge is-${badge.toLowerCase()}`}>
            {badge}
          </span>
        ))}
        {(running || (!open && inlineReply)) && <span aria-hidden="true"> · </span>}
        {running ? (
          <span role="status">Working…</span>
        ) : !open && inlineReply ? (
          <PiInlineText
            text={inlineReply}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
          />
        ) : null}
      </div>
      <div id={contentId}>{renderEntries(open)}</div>
    </div>
  );
}
