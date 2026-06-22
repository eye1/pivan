import { useEffect } from "react";
import { useAppDispatch } from "../store/hooks";
import { notificationDismiss, type Notification } from "../store/slices/uiPrefsSlice";

export function NotificationBanner({ notification }: { notification: Notification }) {
  const dispatch = useAppDispatch();

  useEffect(() => {
    if (!notification.autoDismissMs) return;
    const timeout = window.setTimeout(() => {
      dispatch(notificationDismiss(notification.id));
    }, notification.autoDismissMs);
    return () => window.clearTimeout(timeout);
  }, [dispatch, notification.autoDismissMs, notification.id]);

  return (
    <div className={`notification-banner ${notification.type}`}>
      <span className="notification-banner-message">{notification.message}</span>
      <button
        type="button"
        className="notification-banner-dismiss"
        onClick={() => dispatch(notificationDismiss(notification.id))}
      >
        ×
      </button>
    </div>
  );
}
