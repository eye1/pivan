import type {
  PiSessionDelivery,
  PiSessionDeliveryEvent,
  PiSessionDeliveryMessage,
  PiSessionDeliveryNotice,
} from "../../../shared/piSessionDelivery";
import type { PiMarkdownFileReferenceResolver } from "../domain/piMarkdown";
import { presentSessionDeliveryEvent } from "../model/sessionDeliveryPresentation";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { PiTextBody, type PiMarkdownLinkHandler } from "./PiMarkdown";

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
          ) : view.ending !== "normal" ? (
            <span className="pi-delivery-meta">{view.ending}</span>
          ) : null}
        </>
      }
    >
      <div className="pi-delivery-body">
        {!event.task && event.creatorRequestId && (
          <header className="pi-delivery-header">Request {event.creatorRequestId}</header>
        )}
        <div className="pi-delivery-facts pi-delivery-meta">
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
          <strong>
            {message.duty ? "Duty decision" : message.decision ? "Operator decision" : "Direction"}
          </strong>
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

function SessionNoticeCard({ notice }: { notice: PiSessionDeliveryNotice }) {
  return (
    <div className="pi-delivery-card">
      <div className="pi-delivery-summary">
        <strong>Pivan notice</strong>
        <span className="pi-delivery-meta">{notice.text}</span>
      </div>
    </div>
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
        ) : input.kind === "notice" ? (
          <SessionNoticeCard key={index} notice={input} />
        ) : (
          <SessionMessageCard key={index} message={input} {...links} />
        ),
      )}
    </div>
  );
}
