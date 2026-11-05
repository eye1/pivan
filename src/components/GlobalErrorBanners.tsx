import { useCallback, useRef, useState } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectWorkspaceError } from "../store/selectors/uiPrefsSelectors";
import { workspaceErrorSet } from "../store/slices/uiPrefsSlice";
import { ErrorDetailsDialog } from "./ErrorDetailsDialog";
import { ErrorMessagePreview, type ErrorDetailsRequest } from "./ErrorMessagePreview";
import { NotificationBanner } from "./NotificationBanner";

export function GlobalErrorBanners() {
  const dispatch = useAppDispatch();
  const workspaceError = useAppSelector(selectWorkspaceError);
  const notifications = useAppSelector((state) => state.uiPrefs.notifications);
  const fallbackRef = useRef<HTMLDivElement>(null);
  // A gesture-owned reading snapshot, not a second live error store. Keep it after source expiry.
  const [selected, setSelected] = useState<{
    message: string;
    trigger: HTMLButtonElement;
  } | null>(null);
  const openDetails: ErrorDetailsRequest = (message, trigger) => setSelected({ message, trigger });
  const closeDetails = useCallback(() => setSelected(null), []);

  return (
    <>
      <div ref={fallbackRef} className="global-error-banners" tabIndex={-1}>
        {workspaceError ? (
          <div className="error-banner">
            <ErrorMessagePreview
              message={workspaceError}
              className="error-banner-message"
              onViewDetails={openDetails}
            />
            <button
              type="button"
              className="error-banner-dismiss"
              aria-label="Dismiss workspace error"
              onClick={() => dispatch(workspaceErrorSet(null))}
            >
              ×
            </button>
          </div>
        ) : null}
        {notifications.map((notification) => (
          <NotificationBanner
            key={notification.id}
            notification={notification}
            onViewDetails={openDetails}
          />
        ))}
      </div>
      {selected && (
        <ErrorDetailsDialog {...selected} fallback={fallbackRef} onClose={closeDetails} />
      )}
    </>
  );
}
