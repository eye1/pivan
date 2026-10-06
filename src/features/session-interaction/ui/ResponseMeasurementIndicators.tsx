import { useEffect, useRef, useState } from "react";
import {
  responseMeasurementLabels,
  type PiResponseObservation,
} from "../../../shared/piResponseMeasurement";

/** Presentation-only clock: hidden Session docks and background windows stop ticking. */
export function ResponseMeasurementIndicators({
  observation,
}: {
  observation: PiResponseObservation;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const [now, setNow] = useState(() => Date.now());
  const ticking =
    observation.measurement.phase === "waiting" || observation.measurement.phase === "streaming";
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
  }, [ticking]);
  return (
    <span
      ref={element}
      className="pi-response-measurements"
      aria-label="Response delivery measurements"
    >
      {responseMeasurementLabels(observation, Math.max(now, observation.receivedAt)).map(
        ({ text, title }, index) => (
          <span className="cockpit-general-session-status-value" key={index} title={title}>
            {text}
          </span>
        ),
      )}
    </span>
  );
}
