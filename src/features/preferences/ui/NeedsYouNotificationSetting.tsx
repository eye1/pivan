import { useEffect, useState } from "react";
import {
  readNeedsYouNotifications,
  readSpeakNotifications,
  saveNeedsYouNotifications,
  saveSpeakNotifications,
} from "../../../services/needsYouNotifications";

export function NeedsYouNotificationSetting() {
  return (
    <NotificationSetting
      label="Needs-you notifications"
      descriptionId="needs-you-notifications-description"
      description="Let AI sessions ask for your attention. macOS controls permission and sound."
      errorLabel="needs-you notifications"
      read={readNeedsYouNotifications}
      write={saveNeedsYouNotifications}
    />
  );
}

export function SpeakNotificationsSetting() {
  return (
    <NotificationSetting
      label="Speak notifications"
      descriptionId="speak-notifications-description"
      description="Reads each Pivan notification aloud after its sound, even during Focus or Do Not Disturb."
      errorLabel="spoken notifications"
      read={readSpeakNotifications}
      write={saveSpeakNotifications}
    />
  );
}

interface NotificationSettingProps {
  label: string;
  descriptionId: string;
  description: string;
  errorLabel: string;
  read: () => Promise<boolean>;
  write: (enabled: boolean) => Promise<boolean>;
}

function NotificationSetting({
  label,
  descriptionId,
  description,
  errorLabel,
  read,
  write,
}: NotificationSettingProps) {
  const [value, setValue] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void read().then(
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
  }, [read]);

  async function save(enabled: boolean) {
    if (value === null || saving) return;
    setSaving(true);
    setError(null);
    try {
      setValue(await write(enabled));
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
          <span className="app-setting-label">{label}</span>
          <span id={descriptionId} className="app-setting-description">
            {description}
          </span>
        </span>
        <input
          type="checkbox"
          aria-label={label}
          aria-describedby={descriptionId}
          checked={value === true}
          disabled={saving || value === null}
          onChange={(event) => void save(event.currentTarget.checked)}
        />
      </label>
      {error && (
        <p role="alert">
          Could not {value === null ? "load" : "save"} {errorLabel}: {error}
        </p>
      )}
    </>
  );
}
