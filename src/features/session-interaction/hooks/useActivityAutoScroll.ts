import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

const AUTO_FOLLOW_EPSILON_PX = 4;
const JUMP_CONTEXT_PX = 48;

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
  enabled = true,
  showLatest,
}: {
  activityVersion: unknown;
  enabled?: boolean;
  showLatest?: number;
}) {
  const [autoScroll, setAutoScroll] = useState(true);
  const activityFeedRef = useRef<HTMLDivElement | null>(null);
  const [feedNode, setFeedNode] = useState<HTMLDivElement | null>(null);
  const [contentNode, activityFeedContentRef] = useState<HTMLDivElement | null>(null);
  const readingTopRef = useRef(0);
  const restoreReadingPositionRef = useRef(false);
  const activityFeedBottomRef = useRef<HTMLDivElement | null>(null);
  const lastActivityScrollTopRef = useRef(0);
  const programmaticActivityScrollRef = useRef(false);
  const transientUserScrollIntentRef = useRef<"up" | "down" | null>(null);
  const pointerScrollActiveRef = useRef(false);
  const touchScrollActiveRef = useRef(false);
  const autoScrollRef = useRef(autoScroll);
  const enabledRef = useRef(enabled);
  const [shownLatest, setShownLatest] = useState(showLatest);
  if (shownLatest !== showLatest) {
    setShownLatest(showLatest);
    setAutoScroll(true);
  }
  const pendingAutoScrollFrameRef = useRef<number | null>(null);
  const pendingAutoScrollSettleFrameRef = useRef<number | null>(null);
  const clearProgrammaticScrollFrameRef = useRef<number | null>(null);
  const lastObservedScrollHeightRef = useRef(0);
  const lastObservedClientHeightRef = useRef(0);

  useEffect(() => {
    autoScrollRef.current = autoScroll;
  }, [autoScroll]);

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

  const reconcileActivityFeed = useCallback(() => {
    if (!enabledRef.current || !documentAllowsAutoFollow()) return;
    if (!autoScrollRef.current && !restoreReadingPositionRef.current) return;
    const geometry = readActivityFeedGeometry(activityFeedRef.current);
    if (!geometry) return;

    const { el, maxScrollTop, currentTop } = geometry;
    lastObservedScrollHeightRef.current = el.scrollHeight;
    lastObservedClientHeightRef.current = el.clientHeight;

    const targetTop = autoScrollRef.current
      ? maxScrollTop
      : Math.min(maxScrollTop, Math.max(0, readingTopRef.current));
    restoreReadingPositionRef.current = false;
    if (Math.abs(targetTop - currentTop) <= 1) {
      lastActivityScrollTopRef.current = currentTop;
      return;
    }

    programmaticActivityScrollRef.current = true;
    el.scrollTop = targetTop;
    lastActivityScrollTopRef.current = el.scrollTop;
    clearProgrammaticScrollAfterPaint();
  }, [clearProgrammaticScrollAfterPaint]);

  const scheduleActivityFeedFollow = useCallback(() => {
    if (
      !enabledRef.current ||
      (!autoScrollRef.current && !restoreReadingPositionRef.current) ||
      !documentAllowsAutoFollow() ||
      pendingAutoScrollFrameRef.current !== null
    ) {
      return;
    }
    pendingAutoScrollFrameRef.current = window.requestAnimationFrame(() => {
      pendingAutoScrollFrameRef.current = null;
      reconcileActivityFeed();
      if (!enabledRef.current || !autoScrollRef.current || !documentAllowsAutoFollow()) return;
      pendingAutoScrollSettleFrameRef.current = window.requestAnimationFrame(() => {
        pendingAutoScrollSettleFrameRef.current = null;
        reconcileActivityFeed();
      });
    });
  }, [reconcileActivityFeed]);

  const scheduleActivityFeedFollowForGeometryChange = useCallback(() => {
    const geometry = readActivityFeedGeometry(activityFeedRef.current);
    if (!geometry) {
      lastObservedClientHeightRef.current = 0;
      if (!autoScrollRef.current) restoreReadingPositionRef.current = true;
      return;
    }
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

  const attachActivityFeed = useCallback(
    (node: HTMLDivElement | null) => {
      cancelPendingFollow();
      programmaticActivityScrollRef.current = false;
      transientUserScrollIntentRef.current = null;
      pointerScrollActiveRef.current = false;
      touchScrollActiveRef.current = false;
      activityFeedRef.current = node;
      restoreReadingPositionRef.current = !autoScrollRef.current;
      lastObservedScrollHeightRef.current = 0;
      lastObservedClientHeightRef.current = 0;
      setFeedNode(node);
    },
    [cancelPendingFollow],
  );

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

  useLayoutEffect(() => {
    enabledRef.current = enabled;
    if (enabled) return;
    cancelPendingFollow();
    restoreReadingPositionRef.current = !autoScrollRef.current;
    programmaticActivityScrollRef.current = false;
    transientUserScrollIntentRef.current = null;
    pointerScrollActiveRef.current = false;
    touchScrollActiveRef.current = false;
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
    if (!showLatest) return;
    autoScrollRef.current = true;
    restoreReadingPositionRef.current = false;
  }, [showLatest]);

  useLayoutEffect(() => {
    if (!enabled) return;
    scheduleActivityFeedFollow();
  }, [activityVersion, autoScroll, enabled, feedNode, scheduleActivityFeedFollow, showLatest]);

  useEffect(() => {
    if (!enabled || !feedNode || !contentNode || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      scheduleActivityFeedFollowForGeometryChange();
    });
    observer.observe(contentNode);
    observer.observe(feedNode);
    return () => observer.disconnect();
  }, [contentNode, enabled, feedNode, scheduleActivityFeedFollowForGeometryChange]);

  useEffect(() => {
    if (!enabled || !contentNode || typeof MutationObserver === "undefined") return;
    const observer = new MutationObserver(() => {
      scheduleActivityFeedFollow();
    });
    observer.observe(contentNode, { childList: true, characterData: true, subtree: true });
    return () => observer.disconnect();
  }, [contentNode, enabled, scheduleActivityFeedFollow]);

  const setAutoScrollMode = useCallback(
    (nextAutoScroll: boolean) => {
      autoScrollRef.current = nextAutoScroll;
      setAutoScroll(nextAutoScroll);
      if (!nextAutoScroll) cancelPendingFollow();
    },
    [cancelPendingFollow],
  );

  const resumeActivityFollow = useCallback(() => {
    restoreReadingPositionRef.current = false;
    transientUserScrollIntentRef.current = null;
    pointerScrollActiveRef.current = false;
    touchScrollActiveRef.current = false;
    setAutoScrollMode(true);
    scheduleActivityFeedFollow();
  }, [scheduleActivityFeedFollow, setAutoScrollMode]);

  const jumpToActivity = useCallback(
    (target: HTMLElement) => {
      const feed = activityFeedRef.current;
      if (!enabledRef.current || !feed?.contains(target)) return;
      setAutoScrollMode(false);
      restoreReadingPositionRef.current = false;
      transientUserScrollIntentRef.current = null;
      programmaticActivityScrollRef.current = true;
      const targetTop =
        feed.scrollTop + target.getBoundingClientRect().top - feed.getBoundingClientRect().top;
      const context = Math.min(JUMP_CONTEXT_PX, feed.clientHeight / 4);
      feed.scrollTop = Math.max(0, targetTop - context);
      readingTopRef.current = feed.scrollTop;
      lastActivityScrollTopRef.current = feed.scrollTop;
      clearProgrammaticScrollAfterPaint();
    },
    [clearProgrammaticScrollAfterPaint, setAutoScrollMode],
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
    if (!enabledRef.current) return;
    const geometry = readActivityFeedGeometry(activityFeedRef.current);
    if (!geometry) return;
    const { currentTop, distanceFromBottom } = geometry;
    const isAtBottom = distanceFromBottom <= AUTO_FOLLOW_EPSILON_PX;
    const hasUserScrollGesture = Boolean(
      transientUserScrollIntentRef.current ||
      pointerScrollActiveRef.current ||
      touchScrollActiveRef.current,
    );

    if (
      !hasUserScrollGesture &&
      !autoScrollRef.current &&
      (restoreReadingPositionRef.current || programmaticActivityScrollRef.current)
    )
      return;

    if (isAtBottom) {
      if (!autoScrollRef.current && !hasUserScrollGesture) return;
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
      restoreReadingPositionRef.current = false;
      if (!pointerScrollActiveRef.current && !touchScrollActiveRef.current) {
        transientUserScrollIntentRef.current = null;
      }
    }

    if (!autoScrollRef.current) readingTopRef.current = currentTop;
    lastActivityScrollTopRef.current = currentTop;
  }, [setAutoScrollMode]);

  return {
    viewport: feedNode,
    jumpToActivity,
    activityFeedRef: attachActivityFeed,
    activityFeedContentRef,
    resumeActivityFollow,
    activityFeedBottomRef,
    handleScroll,
    handleActivityWheel,
    handleActivityPointerDown,
    handleActivityTouchStart,
    handleActivityTouchEnd,
    handleActivityKeyDown,
  };
}
