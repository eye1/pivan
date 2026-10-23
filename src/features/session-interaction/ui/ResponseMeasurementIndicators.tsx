import { useEffect, useRef, useState } from "react";
import type { PiToolExecution } from "../../../shared/piActivity";
import {
  responseMeasurementLabels,
  type PiResponseObservation,
} from "../../../shared/piResponseMeasurement";

/** Presentation-only clock: hidden Session docks and background windows stop ticking. */
export function ResponseMeasurementIndicators({
  observation,
  execution,
}: {
  observation?: PiResponseObservation | null;
  execution?: PiToolExecution | null;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const executionStart =
    execution && Number.isFinite(execution.startedAt) ? execution.startedAt : null;
  const ticking =
    executionStart !== null ||
    observation?.measurement.phase === "waiting" ||
    observation?.measurement.phase === "streaming";
  useEffect(() => {
    if (!ticking) return;
    let visible = typeof IntersectionObserver === "undefined";
    let timer: ReturnType<typeof setInterval> | undefined;
    const updateTimer = () => {
      clearInterval(timer);
      timer = undefined;
      if (visible && !document.hidden) {
        setNow(Date.now());
        timer = setInterval(() => setNow(Date.now()), 250);
      }
    };
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => {
            visible = entry.isIntersecting;
            updateTimer();
          });
    if (element.current) observer?.observe(element.current);
    document.addEventListener("visibilitychange", updateTimer);
    updateTimer();
    return () => {
      clearInterval(timer);
      observer?.disconnect();
      document.removeEventListener("visibilitychange", updateTimer);
    };
  }, [ticking, executionStart]);
  if (!observation && executionStart === null) return null;
  return (
    <span
      ref={element}
      className="pi-response-measurements"
      aria-label={observation ? "Response delivery measurements" : "Tool execution timing"}
    >
      {execution && executionStart !== null ? (
        <span
          className="cockpit-general-session-status-value"
          title={`Frontend-observed elapsed execution of longest-running tool: ${execution.name} (${execution.toolId}). Excludes argument preparation; not CPU or provider compute time.`}
        >
          Executing {Math.max(0, Math.floor((now - executionStart) / 1000))}s
        </span>
      ) : null}
      {observation &&
        responseMeasurementLabels(observation, Math.max(now, observation.receivedAt)).map(
          ({ text, title }, index) => (
            <span className="cockpit-general-session-status-value" key={index} title={title}>
              {text}
            </span>
          ),
        )}
    </span>
  );
}
