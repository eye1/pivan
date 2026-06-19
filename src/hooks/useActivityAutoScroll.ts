import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

export function useActivityAutoScroll({
  activityVersion,
  isRunning,
}: {
  activityVersion: unknown;
  isRunning: boolean;
}) {
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef<HTMLDivElement | null>(null);
  const activityFeedContentRef = useRef<HTMLDivElement | null>(null);
  const activityFeedBottomRef = useRef<HTMLDivElement | null>(null);
  const lastActivityScrollTopRef = useRef(0);
  const programmaticActivityScrollRef = useRef(false);
  const transientUserScrollIntentRef = useRef<"up" | "down" | null>(null);
  const pointerScrollActiveRef = useRef(false);
  const touchScrollActiveRef = useRef(false);
  const autoScrollRef = useRef(autoScroll);
  const pendingAutoScrollFrameRef = useRef<number | null>(null);

  useEffect(() => {
    autoScrollRef.current = autoScroll;
  }, [autoScroll]);

  const scrollActivityFeedToBottom = useCallback(() => {
    const el = activityFeedRef.current;
    if (!el) return;
    const applyScroll = () => {
      if (!autoScrollRef.current) return;
      const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
      programmaticActivityScrollRef.current = true;
      el.scrollTop = maxScrollTop;
      activityFeedBottomRef.current?.scrollIntoView?.({ block: "end" });
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
      lastActivityScrollTopRef.current = el.scrollTop;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          programmaticActivityScrollRef.current = false;
        });
      });
    };
    applyScroll();
    window.requestAnimationFrame(applyScroll);
  }, []);

  const scheduleActivityFeedFollow = useCallback(() => {
    if (!autoScrollRef.current || pendingAutoScrollFrameRef.current !== null) return;
    pendingAutoScrollFrameRef.current = window.requestAnimationFrame(() => {
      pendingAutoScrollFrameRef.current = null;
      if (autoScrollRef.current) scrollActivityFeedToBottom();
    });
  }, [scrollActivityFeedToBottom]);

  useEffect(() => {
    const endPointerScroll = () => {
      pointerScrollActiveRef.current = false;
    };
    window.addEventListener("pointerup", endPointerScroll);
    window.addEventListener("pointercancel", endPointerScroll);
    return () => {
      window.removeEventListener("pointerup", endPointerScroll);
      window.removeEventListener("pointercancel", endPointerScroll);
      if (pendingAutoScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(pendingAutoScrollFrameRef.current);
      }
    };
  }, []);

  useLayoutEffect(() => {
    if (!autoScroll) return;
    scheduleActivityFeedFollow();
  }, [activityVersion, autoScroll, isRunning, scheduleActivityFeedFollow]);

  useEffect(() => {
    const content = activityFeedContentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      scheduleActivityFeedFollow();
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [scheduleActivityFeedFollow]);

  useEffect(() => {
    const content = activityFeedContentRef.current;
    if (!content || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      scheduleActivityFeedFollow();
    });
    observer.observe(content, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [scheduleActivityFeedFollow]);

  const setAutoScrollMode = useCallback((enabled: boolean) => {
    autoScrollRef.current = enabled;
    setAutoScroll(enabled);
  }, []);

  const handleActivityWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    if (event.deltaY < 0) transientUserScrollIntentRef.current = "up";
    else if (event.deltaY > 0) transientUserScrollIntentRef.current = "down";
  }, []);

  const handleActivityPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget) return;
    pointerScrollActiveRef.current = true;
  }, []);

  const handleActivityTouchStart = useCallback(() => {
    touchScrollActiveRef.current = true;
  }, []);

  const handleActivityTouchEnd = useCallback(() => {
    touchScrollActiveRef.current = false;
  }, []);

  const handleActivityKeyDown = useCallback((event: React.KeyboardEvent<HTMLDivElement>) => {
    if (["ArrowUp", "PageUp", "Home"].includes(event.key)) {
      transientUserScrollIntentRef.current = "up";
    }
    if (["ArrowDown", "PageDown", "End", " "].includes(event.key)) {
      transientUserScrollIntentRef.current = "down";
    }
  }, []);

  const handleScroll = useCallback(() => {
    const el = activityFeedRef.current;
    if (!el) return;
    const currentTop = el.scrollTop;
    const distanceFromBottom = el.scrollHeight - currentTop - el.clientHeight;
    const isAtBottom = distanceFromBottom <= 4;
    const hasUserScrollGesture = Boolean(
      transientUserScrollIntentRef.current ||
      pointerScrollActiveRef.current ||
      touchScrollActiveRef.current,
    );

    if (isAtBottom) {
      setAutoScrollMode(true);
      transientUserScrollIntentRef.current = null;
      lastActivityScrollTopRef.current = currentTop;
      return;
    }

    const isProgrammaticForwardScroll =
      programmaticActivityScrollRef.current && currentTop >= lastActivityScrollTopRef.current - 1;
    if (isProgrammaticForwardScroll) {
      lastActivityScrollTopRef.current = currentTop;
      return;
    }

    if (hasUserScrollGesture) {
      setAutoScrollMode(false);
      if (!pointerScrollActiveRef.current && !touchScrollActiveRef.current) {
        transientUserScrollIntentRef.current = null;
      }
    }

    lastActivityScrollTopRef.current = currentTop;
  }, [setAutoScrollMode]);

  return {
    activityFeedRef,
    activityFeedContentRef,
    activityFeedBottomRef,
    handleScroll,
    handleActivityWheel,
    handleActivityPointerDown,
    handleActivityTouchStart,
    handleActivityTouchEnd,
    handleActivityKeyDown,
  };
}
