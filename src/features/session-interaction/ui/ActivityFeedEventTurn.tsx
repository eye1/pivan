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
  renderEntries: (open: boolean, hasOpened: boolean, singleTask: string | null) => ReactNode;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
}) {
  const [disclosure, setDisclosure] = useState<"unopened" | "open" | "closed">("unopened");
  const open = disclosure === "open";
  const contentId = useId();
  const { tasks, badges, singleTask } = presentEventTurn(events);
  return (
    <div className="pi-event-turn">
      <div className="pi-event-turn-header">
        <button
          className="pi-event-turn-toggle"
          type="button"
          aria-label={`Work in response to ${tasks}`}
          aria-expanded={open}
          aria-controls={contentId}
          onClick={() => setDisclosure(open ? "closed" : "open")}
        >
          <span className="pi-event-disclosure-arrow" aria-hidden="true" />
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
      <div id={contentId}>{renderEntries(open, disclosure !== "unopened", singleTask)}</div>
    </div>
  );
}
