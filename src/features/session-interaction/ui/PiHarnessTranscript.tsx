import { Activity, useState } from "react";
import type { useActivityAutoScroll } from "../hooks/useActivityAutoScroll";
import { useActivityFeedPlan } from "../hooks/useActivityFeedPlan";
import { ActivityFeed, type ActivityFeedProps } from "./ActivityFeed";
import { OpenQuestionLine } from "./OpenQuestionLine";

export function PiHarnessTranscript({
  visible,
  status,
  hasModels,
  scroll: {
    viewport,
    jumpToActivity,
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
  dismissedQuestions,
  onDismissQuestion,
}: {
  visible: boolean;
  status: string;
  hasModels: boolean;
  scroll: ReturnType<typeof useActivityAutoScroll>;
  feed: ActivityFeedProps;
  dismissedQuestions: ReadonlySet<string>;
  onDismissQuestion: (key: string) => void;
}) {
  const plan = useActivityFeedPlan(feed);
  const [formTarget, setFormTarget] = useState<HTMLDetailsElement | null>(null);
  const [repliesTarget, setRepliesTarget] = useState<HTMLDivElement | null>(null);
  const { openQuestion, openReplies } = plan;
  const repliesAreNewer =
    openReplies &&
    (!openQuestion ||
      openReplies.index > openQuestion.index ||
      (openReplies.index === openQuestion.index && openReplies.partIndex > openQuestion.partIndex));
  const reminder = repliesAreNewer
    ? {
        key: openReplies.key,
        title: openReplies.labels.join(" / "),
        target: repliesTarget,
        queuedKey: feed.queuedQuickReplyKey,
      }
    : openQuestion && {
        key: openQuestion.key,
        title: openQuestion.payload.title || openQuestion.payload.questions[0].label,
        target: formTarget,
        queuedKey: feed.queuedQuestionnaireKey,
      };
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
          <ActivityFeed
            {...feed}
            plan={plan}
            openQuestionnaireRef={setFormTarget}
            openRepliesRef={setRepliesTarget}
          />
          <div ref={activityFeedBottomRef} aria-hidden="true" />
        </div>
      </div>
      {visible &&
      viewport &&
      reminder?.target &&
      reminder.key !== reminder.queuedKey &&
      !dismissedQuestions.has(reminder.key) ? (
        <OpenQuestionLine
          key={reminder.key}
          title={reminder.title}
          viewport={viewport}
          target={reminder.target}
          onJump={jumpToActivity}
          onDismiss={() => onDismissQuestion(reminder.key)}
        />
      ) : null}
    </Activity>
  );
}
