import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  isPresentationActive,
  subscribePresentationActivity,
} from "../../../shared/rendering/presentationActivity";
import { useAppSelector } from "../../../store/hooks";
import { sampleTimingPresentation, timingPresentationKey } from "../domain/timingPresentation";
import { selectTimingPresentationInput } from "../state/piRpcSelectors";

const TIMING_REFRESH_MS = 10_000;

export function useTimingPresentation<T extends HTMLElement = HTMLElement>(id: string) {
  const input = useAppSelector((state) => selectTimingPresentationInput(state, id));
  const element = useRef<T>(null);
  const [sample, setSample] = useState(() => sampleTimingPresentation(input, Date.now()));
  const [visible, setVisible] = useState(typeof IntersectionObserver === "undefined");
  const presentationActive = useSyncExternalStore(
    subscribePresentationActivity,
    isPresentationActive,
  );
  const [interacting, setInteracting] = useState(false);
  const nextAt = useRef(sample.sampledAt + TIMING_REFRESH_MS);
  const wasVisible = useRef(visible);
  const wasActive = useRef(presentationActive);
  const onInteractionChange = useCallback((active: boolean) => {
    nextAt.current = Date.now() + TIMING_REFRESH_MS;
    setInteracting(active);
  }, []);

  useEffect(() => {
    if (!element.current || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting));
    observer.observe(element.current);
    return () => observer.disconnect();
  }, []);

  const key = timingPresentationKey(input);
  const sampledKey = timingPresentationKey(sample.input);
  useEffect(() => {
    const revealed = (visible && !wasVisible.current) || (presentationActive && !wasActive.current);
    wasVisible.current = visible;
    wasActive.current = presentationActive;
    if (!visible) return;
    const publish = () => {
      const now = Date.now();
      nextAt.current = now + TIMING_REFRESH_MS;
      setSample(sampleTimingPresentation(input, now));
    };
    if (key !== sampledKey || revealed) {
      publish();
      return;
    }
    if (!presentationActive || interacting) return;
    const phase = input.timing?.phase;
    if (!(phase && phase !== "idle") && input.timing === sample.input.timing) return;
    const timer = setTimeout(
      () => {
        if (isPresentationActive()) publish();
      },
      Math.max(0, nextAt.current - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [input, key, sampledKey, sample, visible, presentationActive, interacting]);

  return { element, sample, onInteractionChange };
}
