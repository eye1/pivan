import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const AUTO_FOLLOW_EPSILON_PX = 4;

type ActivityFeedGeometry = {
  el: HTMLDivElement;
  maxScrollTop: number;
  currentTop: number;
  distanceFromBottom: number;
};

function readActivityFeedGeometry(el: HTMLDivElement | null): ActivityFeedGeometry | null {
  if (!el || !el.isConnected || el.clientHeight <= 0) return null;
  const maxScrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
  const currentTop = el.scrollTop;
  return {
    el,
    maxScrollTop,
    currentTop,
    distanceFromBottom: maxScrollTop - currentTop,
  };
}

function documentAllowsAutoFollow() {
  return typeof document === "undefined" || document.visibilityState !== "hidden";
}

export function useActivityAutoScroll({
  activityVersion,
  isRunning,
  enabled = true,
}: {
  activityVersion: unknown;
  isRunning: boolean;
  enabled?: boolean;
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
  const enabledRef = useRef(enabled);
  const isRunningRef = useRef(isRunning);
  const pendingAutoScrollFrameRef = useRef<number | null>(null);
  const pendingAutoScrollSettleFrameRef = useRef<number | null>(null);
  const clearProgrammaticScrollFrameRef = useRef<number | null>(null);
  const lastObservedScrollHeightRef = useRef(0);
  const lastObservedClientHeightRef = useRef(0);

  useEffect(() => {
    autoScrollRef.current = autoScroll;
  }, [autoScroll]);

  useEffect(() => {
    enabledRef.current = enabled;
  }, [enabled]);

  useEffect(() => {
    isRunningRef.current = isRunning;
  }, [isRunning]);

  const cancelPendingFollow = useCallback(() => {
    if (pendingAutoScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingAutoScrollFrameRef.current);
      pendingAutoScrollFrameRef.current = null;
    }
    if (pendingAutoScrollSettleFrameRef.current !== null) {
      window.cancelAnimationFrame(pendingAutoScrollSettleFrameRef.current);
      pendingAutoScrollSettleFrameRef.current = null;
    }
  }, []);

  const clearProgrammaticScrollAfterPaint = useCallback(() => {
    if (clearProgrammaticScrollFrameRef.current !== null) {
      window.cancelAnimationFrame(clearProgrammaticScrollFrameRef.current);
    }
    clearProgrammaticScrollFrameRef.current = window.requestAnimationFrame(() => {
      clearProgrammaticScrollFrameRef.current = null;
      programmaticActivityScrollRef.current = false;
    });
  }, []);

  const scrollActivityFeedToBottom = useCallback(() => {
    if (!enabledRef.current || !autoScrollRef.current || !documentAllowsAutoFollow()) return;
    const geometry = readActivityFeedGeometry(activityFeedRef.current);
    if (!geometry) return;

    const { el, maxScrollTop, currentTop } = geometry;
    lastObservedScrollHeightRef.current = el.scrollHeight;
    lastObservedClientHeightRef.current = el.clientHeight;

    if (Math.abs(maxScrollTop - currentTop) <= 1) {
      lastActivityScrollTopRef.current = currentTop;
      return;
    }

    programmaticActivityScrollRef.current = true;
    el.scrollTop = maxScrollTop;
    lastActivityScrollTopRef.current = el.scrollTop;
    clearProgrammaticScrollAfterPaint();
  }, [clearProgrammaticScrollAfterPaint]);

  const scheduleActivityFeedFollow = useCallback(() => {
    if (
      !enabledRef.current ||
      !autoScrollRef.current ||
      !documentAllowsAutoFollow() ||
      pendingAutoScrollFrameRef.current !== null
    ) {
      return;
    }
    pendingAutoScrollFrameRef.current = window.requestAnimationFrame(() => {
      pendingAutoScrollFrameRef.current = null;
      scrollActivityFeedToBottom();
      if (!enabledRef.current || !autoScrollRef.current || !documentAllowsAutoFollow()) return;
      pendingAutoScrollSettleFrameRef.current = window.requestAnimationFrame(() => {
        pendingAutoScrollSettleFrameRef.current = null;
        scrollActivityFeedToBottom();
      });
    });
  }, [scrollActivityFeedToBottom]);

  const scheduleActivityFeedFollowForGeometryChange = useCallback(() => {
    const geometry = readActivityFeedGeometry(activityFeedRef.current);
    if (!geometry) return;
    const nextScrollHeight = geometry.el.scrollHeight;
    const nextClientHeight = geometry.el.clientHeight;
    if (
      nextScrollHeight === lastObservedScrollHeightRef.current &&
      nextClientHeight === lastObservedClientHeightRef.current
    ) {
      return;
    }
    scheduleActivityFeedFollow();
  }, [scheduleActivityFeedFollow]);

  useEffect(() => {
    const endPointerScroll = () => {
      pointerScrollActiveRef.current = false;
    };
    window.addEventListener("pointerup", endPointerScroll);
    window.addEventListener("pointercancel", endPointerScroll);
    return () => {
      window.removeEventListener("pointerup", endPointerScroll);
      window.removeEventListener("pointercancel", endPointerScroll);
      cancelPendingFollow();
      if (clearProgrammaticScrollFrameRef.current !== null) {
        window.cancelAnimationFrame(clearProgrammaticScrollFrameRef.current);
      }
    };
  }, [cancelPendingFollow]);

  useEffect(() => {
    if (!enabled) {
      cancelPendingFollow();
      programmaticActivityScrollRef.current = false;
    }
  }, [cancelPendingFollow, enabled]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      if (documentAllowsAutoFollow()) {
        scheduleActivityFeedFollow();
      } else {
        cancelPendingFollow();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [cancelPendingFollow, scheduleActivityFeedFollow]);

  useLayoutEffect(() => {
    if (!autoScroll || !enabled) return;
    scheduleActivityFeedFollow();
  }, [activityVersion, autoScroll, enabled, scheduleActivityFeedFollow]);

  useEffect(() => {
    const content = activityFeedContentRef.current;
    if (!content || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      scheduleActivityFeedFollowForGeometryChange();
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [scheduleActivityFeedFollowForGeometryChange]);

  useEffect(() => {
    const content = activityFeedContentRef.current;
    if (!content || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      if (!isRunningRef.current) return;
      scheduleActivityFeedFollowForGeometryChange();
    });
    observer.observe(content, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [scheduleActivityFeedFollowForGeometryChange]);

  const setAutoScrollMode = useCallback(
    (nextAutoScroll: boolean) => {
      autoScrollRef.current = nextAutoScroll;
      setAutoScroll(nextAutoScroll);
      if (!nextAutoScroll) cancelPendingFollow();
    },
    [cancelPendingFollow],
  );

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
    const geometry = readActivityFeedGeometry(activityFeedRef.current);
    if (!geometry) return;
    const { currentTop, distanceFromBottom } = geometry;
    const isAtBottom = distanceFromBottom <= AUTO_FOLLOW_EPSILON_PX;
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
