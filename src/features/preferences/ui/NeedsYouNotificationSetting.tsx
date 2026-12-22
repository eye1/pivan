import { useEffect, useState } from "react";
import {
  readNeedsYouNotifications,
  saveNeedsYouNotifications,
} from "../../../services/needsYouNotifications";

export function NeedsYouNotificationSetting() {
  const [value, setValue] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void readNeedsYouNotifications().then(
      (enabled) => {
        if (active) setValue(enabled);
      },
      (reason: unknown) => {
        if (active) setError(String(reason));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  async function save(enabled: boolean) {
    if (value === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      setValue(await saveNeedsYouNotifications(enabled));
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }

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
          disabled={saving || value === null}
          onChange={(event) => void save(event.currentTarget.checked)}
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
