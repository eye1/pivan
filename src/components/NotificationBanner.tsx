import { useContext, useEffect } from "react";
import { useAppDispatch } from "../store/hooks";
import { notificationDismiss, type Notification } from "../store/slices/uiPrefsSlice";
import { openCreatorSession } from "../features/session-launch/state/openCreatorSession";
import { PiSessionSelectionContext } from "../features/session-launch/hooks/usePiSessionShell";

import { ErrorMessagePreview, type ErrorDetailsRequest } from "./ErrorMessagePreview";

export function NotificationBanner({
  notification,
  onViewDetails,
}: {
  notification: Notification;
  onViewDetails: ErrorDetailsRequest;
}) {
  const dispatch = useAppDispatch();
  const selectSession = useContext(PiSessionSelectionContext);

  useEffect(() => {
    if (!notification.autoDismissMs) return;
    const timeout = window.setTimeout(() => {
      dispatch(notificationDismiss(notification.id));
    }, notification.autoDismissMs);
    return () => window.clearTimeout(timeout);
  }, [dispatch, notification.autoDismissMs, notification.id]);

  return (
    <div className={`notification-banner ${notification.type}`}>
      {notification.type === "error" ? (
        <ErrorMessagePreview
          message={notification.message}
          className="notification-banner-message"
          onViewDetails={onViewDetails}
        />
      ) : (
        <span className="notification-banner-message">{notification.message}</span>
      )}
      {notification.openCreator && (
        <button
          type="button"
          onClick={() => {
            if (dispatch(openCreatorSession(notification.openCreator!, selectSession)))
              dispatch(notificationDismiss(notification.id));
          }}
        >
          Open
        </button>
      )}
      <button
        type="button"
        className="notification-banner-dismiss"
        aria-label="Dismiss notification"
        onClick={() => dispatch(notificationDismiss(notification.id))}
      >
        ×
      </button>
    </div>
  );
}
