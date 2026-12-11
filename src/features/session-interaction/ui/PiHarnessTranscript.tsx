import { Activity, type ComponentProps } from "react";
import type { useActivityAutoScroll } from "../hooks/useActivityAutoScroll";
import { ActivityFeed } from "./ActivityFeed";

export function PiHarnessTranscript({
  visible,
  status,
  hasModels,
  scroll: {
    activityFeedRef,
    activityFeedContentRef,
    activityFeedBottomRef,
    handleScroll,
    handleActivityWheel,
    handleActivityPointerDown,
    handleActivityTouchStart,
    handleActivityTouchEnd,
    handleActivityKeyDown,
  },
  feed,
}: {
  visible: boolean;
  status: string;
  hasModels: boolean;
  scroll: ReturnType<typeof useActivityAutoScroll>;
  feed: ComponentProps<typeof ActivityFeed>;
}) {
  return (
    <Activity mode={visible ? "visible" : "hidden"}>
      <div
        className="pi-activity-feed"
        ref={activityFeedRef}
        onScroll={handleScroll}
        onWheel={handleActivityWheel}
        onPointerDown={handleActivityPointerDown}
        onTouchStart={handleActivityTouchStart}
        onTouchEnd={handleActivityTouchEnd}
        onTouchCancel={handleActivityTouchEnd}
        onKeyDown={handleActivityKeyDown}
        tabIndex={0}
      >
        <div className="pi-activity-feed-content" ref={activityFeedContentRef}>
          {feed.activityLog.length === 0 && status === "disconnected" && (
            <div className="pi-placeholder">
              <div className="pi-placeholder-title">Pi Harness Panel</div>
              <div className="pi-placeholder-text">
                Connecting to AI session... Type a message below to begin.
              </div>
            </div>
          )}
          {feed.activityLog.length === 0 && status === "connecting" && (
            <div className="pi-placeholder">
              <div className="pi-placeholder-text">Connecting to pi...</div>
            </div>
          )}
          {feed.activityLog.length === 0 && status === "connected" && (
            <div className="pi-placeholder">
              <div className="pi-placeholder-text">Type a message below to start.</div>
              {!hasModels && (
                <div className="pi-auth-onboarding-hint" role="note">
                  <strong>No usable Pi models are currently available.</strong>
                  <span>
                    Type <code>/login</code> to sign in with OAuth/subscription or save an API key
                    inside Pivan. This hint is informational and does not block the session.
                  </span>
                </div>
              )}
            </div>
          )}
          <ActivityFeed {...feed} />
          <div ref={activityFeedBottomRef} aria-hidden="true" />
        </div>
      </div>
    </Activity>
  );
}
