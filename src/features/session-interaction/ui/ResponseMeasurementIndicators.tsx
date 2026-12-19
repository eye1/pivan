import { useEffect, useId, useRef, useState } from "react";
import type { PiToolExecution } from "../../../shared/piActivity";
import {
  responseFirstMs,
  responseMeasurementLabels,
  type PiResponseObservation,
} from "../../../shared/piResponseMeasurement";
import { startPresentationInterval } from "../../../shared/rendering/presentationActivity";

export function ResponseMeasurementIndicators({
  observation,
  execution,
}: {
  observation?: PiResponseObservation | null;
  execution?: PiToolExecution | null;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const disclosureGroup = useId();
  const [now, setNow] = useState(() => Date.now());
  const executionStart =
    execution && Number.isFinite(execution.startedAt) ? execution.startedAt : null;
  const measurement = observation?.measurement;
  const ticking =
    executionStart !== null ||
    (measurement !== undefined &&
      (measurement.phase === "waiting" || measurement.phase === "streaming") &&
      responseFirstMs(measurement) === null);
  useEffect(() => {
    if (!ticking) return;
    const startClock = () => startPresentationInterval(() => setNow(Date.now()), 250);
    if (typeof IntersectionObserver === "undefined") return startClock();
    let stopClock: (() => void) | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        stopClock ??= startClock();
      } else {
        stopClock?.();
        stopClock = undefined;
      }
    });
    if (element.current) observer.observe(element.current);
    return () => {
      observer.disconnect();
      stopClock?.();
    };
  }, [ticking, executionStart]);
  const labels = observation
    ? responseMeasurementLabels(observation, Math.max(now, observation.receivedAt))
    : [];
  if (labels.length === 0 && executionStart === null) return null;
  return (
    <span
      ref={element}
      className="pi-response-measurements"
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.target instanceof Element) {
          event.target.closest("details")?.removeAttribute("open");
        }
      }}
      aria-label={labels.length ? "Response delivery measurements" : "Tool execution timing"}
    >
      {execution && executionStart !== null ? (
        <details
          className="measurement-details response-measurement-details"
          name={disclosureGroup}
          key={`execution:${execution.toolId}`}
        >
          <summary
            className="cockpit-general-session-status-value"
            title="Elapsed execution of the longest-running tool; open for details."
          >
            Executing {Math.max(0, Math.floor((now - executionStart) / 1000))}s
          </summary>
          <span className="measurement-details-content">
            Frontend-observed elapsed execution of longest-running tool: {execution.name} (
            {execution.toolId}). Excludes argument preparation; not CPU or provider compute time.
          </span>
        </details>
      ) : null}
      {labels.map(({ text, title, detail }) => (
        <details
          className="measurement-details response-measurement-details"
          name={disclosureGroup}
          key={text.split(" ")[0]}
        >
          <summary className="cockpit-general-session-status-value" title={title}>
            {text}
          </summary>
          <span className="measurement-details-content">{detail}</span>
        </details>
      ))}
    </span>
  );
}
