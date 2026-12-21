import type {
  PiSessionDelivery,
  PiSessionDeliveryEvent,
  PiSessionDeliveryMessage,
} from "../../../shared/piSessionDelivery";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { presentSessionDeliveryEvent } from "../domain/sessionDeliveryPresentation";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { PiMarkdownLink, PiTextBody, type PiMarkdownLinkHandler } from "./PiMarkdown";
import { ReplyCopyButton } from "./ReplyCopyButton";

interface DeliveryLinks {
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
}

function SessionEventCard({ event, ...links }: { event: PiSessionDeliveryEvent } & DeliveryLinks) {
  const view = presentSessionDeliveryEvent(event);
  return (
    <LazyActivityDetails
      className="pi-delivery-card"
      summaryClassName="pi-delivery-summary"
      summary={
        <>
          <strong>{view.taskLabel}</strong>
          <span className="pi-delivery-meta">
            {view.role} · {view.lane}
          </span>
          {view.badge ? (
            <span
              className={`pi-delivery-badge ${view.badge === "Error" ? "is-error" : "is-stop"}`}
            >
              {view.badge}
            </span>
          ) : (
            <span className="pi-delivery-meta">{view.ending}</span>
          )}
        </>
      }
    >
      <div className="pi-delivery-body">
        <header className="pi-delivery-header">
          {view.checklistHref && links.onOpenMarkdownLink ? (
            <PiMarkdownLink href={view.checklistHref} onOpenMarkdownLink={links.onOpenMarkdownLink}>
              {view.taskLabel} checklist
            </PiMarkdownLink>
          ) : (
            !event.task && event.creatorRequestId && <span>Request {event.creatorRequestId}</span>
          )}
          {event.transcript && (
            <ReplyCopyButton label="Copy transcript path" text={event.transcript} />
          )}
        </header>
        <div className="pi-delivery-facts pi-delivery-meta">
          <span>Lane: {view.lane}</span>
          <span>Ended: {view.ending}</span>
          {view.localTime ? (
            <time dateTime={event.time}>{view.localTime}</time>
          ) : (
            <span>Time unavailable</span>
          )}
          {event.truncated && <strong>Truncated</strong>}
        </div>
        {view.reply ? (
          <PiTextBody text={view.reply} renderMarkdown {...links} />
        ) : (
          <div className="pi-delivery-meta">{view.emptyReply}</div>
        )}
        <LazyActivityDetails
          className="pi-delivery-raw"
          summaryClassName="pi-delivery-raw-summary"
          summary="Raw event"
        >
          <pre>{event.raw}</pre>
        </LazyActivityDetails>
      </div>
    </LazyActivityDetails>
  );
}

function SessionMessageCard({
  message,
  ...links
}: { message: PiSessionDeliveryMessage } & DeliveryLinks) {
  return (
    <LazyActivityDetails
      className="pi-delivery-card"
      summaryClassName="pi-delivery-summary"
      summary={
        <>
          <strong>{message.decision ? "Operator decision" : "Direction"}</strong>
          <span className="pi-delivery-meta">Session {message.sender}</span>
        </>
      }
    >
      <div className="pi-delivery-body">
        <PiTextBody
          text={message.text}
          renderMarkdown
          nestedLists={message.decision && Boolean(message.answers?.length)}
          {...links}
        />
      </div>
    </LazyActivityDetails>
  );
}

export function SessionDeliveryCards({
  delivery,
  ...links
}: { delivery: PiSessionDelivery } & DeliveryLinks) {
  return (
    <div className="pi-session-delivery">
      {delivery.inputs.map((input, index) =>
        input.kind === "event" ? (
          <SessionEventCard key={`${input.id}:${index}`} event={input} {...links} />
        ) : (
          <SessionMessageCard key={index} message={input} {...links} />
        ),
      )}
    </div>
  );
}
