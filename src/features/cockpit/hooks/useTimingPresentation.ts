import { useCallback, useEffect, useRef, useState } from "react";
import {
  sampleTimingPresentation,
  timingPresentationKey,
  type TimingPresentationInput,
} from "../domain/timingPresentation";

const TIMING_REFRESH_MS = 10_000;

/** Timing-only sampling. Parent renders neither publish raw facts nor postpone the deadline. */
export function useTimingPresentation(input: TimingPresentationInput) {
  const element = useRef<HTMLElement>(null);
  const [sample, setSample] = useState(() => sampleTimingPresentation(input, Date.now()));
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  const [pageVisible, setPageVisible] = useState(!document.hidden);
  const [interacting, setInteracting] = useState(false);
  const nextAt = useRef(sample.sampledAt + TIMING_REFRESH_MS);
  const suspended = useRef(false);
  const key = timingPresentationKey(input);
  const onInteractionChange = useCallback((active: boolean) => {
    // Both opening and ending an interaction establish a fresh cooldown.
    nextAt.current = Date.now() + TIMING_REFRESH_MS;
    setInteracting(active);
  }, []);

  useEffect(() => {
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    if (element.current) observer?.observe(element.current);
    const update = () => setPageVisible(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => {
      observer?.disconnect();
      document.removeEventListener("visibilitychange", update);
    };
  }, []);

  useEffect(() => {
    if (!visible || !pageVisible) {
      suspended.current = true;
      return;
    }
    const publish = () => {
      nextAt.current = Date.now() + TIMING_REFRESH_MS;
      setSample(sampleTimingPresentation(input, Date.now()));
    };
    // Important events update in place even while a tooltip is held open.
    if (key !== sample.key || suspended.current) {
      suspended.current = false;
      publish();
      return;
    }
    if (interacting) return;
    const live = input.timing?.phase && input.timing.phase !== "idle";
    const changed =
      input.timing !== sample.input.timing ||
      input.elapsed?.ms !== sample.input.elapsed?.ms ||
      input.activityRange?.endMs !== sample.input.activityRange?.endMs;
    if (!live && !changed) return;
    const timer = setTimeout(publish, Math.max(0, nextAt.current - Date.now()));
    return () => clearTimeout(timer);
  }, [input, key, sample, visible, pageVisible, interacting]);

  return { element, sample, onInteractionChange };
}
