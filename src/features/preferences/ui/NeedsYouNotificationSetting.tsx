import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { applyNeedsYouNotifications } from "../../../store/thunks/needsYouNotificationsThunks";

export function NeedsYouNotificationSetting() {
  const dispatch = useAppDispatch();
  const { value, pending, error } = useAppSelector((state) => state.uiPrefs.needsYouNotifications);
  useEffect(() => {
    void dispatch(applyNeedsYouNotifications());
  }, [dispatch]);

  return (
    <>
      <label className="app-setting-row">
        <span className="app-setting-copy">
          <span className="app-setting-label">Needs-you notifications</span>
          <span id="needs-you-notifications-description" className="app-setting-description">
            Let AI sessions ask for your attention. macOS controls permission and sound.
          </span>
        </span>
        <input
          type="checkbox"
          aria-label="Needs-you notifications"
          aria-describedby="needs-you-notifications-description"
          checked={value === true}
          disabled={pending || value === null}
          onChange={(event) => void dispatch(applyNeedsYouNotifications(event.target.checked))}
        />
      </label>
      {error && (
        <p role="alert">
          Could not {value === null ? "load" : "save"} needs-you notifications: {error}
        </p>
      )}
    </>
  );
}
