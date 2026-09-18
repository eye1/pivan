import { useCallback, useLayoutEffect, useRef } from "react";

/** One inner scroller's follow intent; callers own streaming eligibility and identity. */
export function useToolPreviewFollow(enabled: boolean, renderedContent: string) {
  const previewRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const followingRef = useRef(enabled);
  const lastScrollTopRef = useRef(0);
  const pendingFrameRef = useRef<number | null>(null);

  const handleScroll = useCallback(() => {
    const el = previewRef.current;
    if (!el) return;
    const previousTop = lastScrollTopRef.current;
    lastScrollTopRef.current = el.scrollTop;
    // Layout can clamp the old offset downward while still leaving us at bottom.
    // Classify that before upward motion; no frame-wide suppression of user input.
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= 4) {
      followingRef.current = enabled;
    } else if (el.scrollTop < previousTop - 1) {
      followingRef.current = false;
    }
  }, [enabled]);

  const scheduleFollow = useCallback(() => {
    if (!followingRef.current || pendingFrameRef.current !== null) return;
    pendingFrameRef.current = window.requestAnimationFrame(() => {
      pendingFrameRef.current = null;
      const el = previewRef.current;
      if (!el) return;
      // Respect a gesture even if its scroll event has not been delivered yet.
      handleScroll();
      if (!followingRef.current) return;
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
      lastScrollTopRef.current = el.scrollTop;
    });
  }, [handleScroll]);

  useLayoutEffect(() => {
    followingRef.current = enabled;
    if (enabled) scheduleFollow();
    return () => {
      followingRef.current = false;
      if (pendingFrameRef.current !== null) {
        window.cancelAnimationFrame(pendingFrameRef.current);
        pendingFrameRef.current = null;
      }
    };
  }, [enabled, scheduleFollow]);

  useLayoutEffect(() => {
    if (enabled) scheduleFollow();
  }, [enabled, renderedContent, scheduleFollow]);

  useLayoutEffect(() => {
    if (!enabled || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(scheduleFollow);
    if (contentRef.current) observer.observe(contentRef.current);
    if (previewRef.current) observer.observe(previewRef.current);
    return () => observer.disconnect();
  }, [enabled, scheduleFollow]);

  return { previewRef, contentRef, handleScroll };
}
