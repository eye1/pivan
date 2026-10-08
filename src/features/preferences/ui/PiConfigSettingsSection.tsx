import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { piRpcGetConfigControls, piRpcSetConfigControl } from "../../../services/piRpc";
import {
  PI_CONFIG_CONTROLS,
  type PiConfigControlKey,
  type PiConfigControls,
} from "../../../shared/piConfigControls";

/** One modal-lifetime configuration owner; serialize writes and display confirmed snapshots only. */
export function PiConfigSettingsSection({ focusOnOpen }: { focusOnOpen: boolean }) {
  const sectionRef = useRef<HTMLElement>(null);
  const generation = useRef(0);
  const [settings, setSettings] = useState<PiConfigControls | null>(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  async function load() {
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const snapshot = await piRpcGetConfigControls();
      if (request === generation.current) setSettings(snapshot.settings);
    } catch (error) {
      if (request === generation.current) setError(String(error));
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  useEffect(() => {
    const lifetime = generation;
    const request = ++lifetime.current;
    void piRpcGetConfigControls()
      .then((snapshot) => {
        if (request === lifetime.current) setSettings(snapshot.settings);
      })
      .catch((error: unknown) => {
        if (request === lifetime.current) setError(String(error));
      })
      .finally(() => {
        if (request === lifetime.current) setBusy(false);
      });
    return () => {
      lifetime.current++;
    };
  }, []);
  useEffect(() => {
    if (focusOnOpen) {
      sectionRef.current?.scrollIntoView?.({ block: "start" });
      sectionRef.current?.focus();
    }
  }, [focusOnOpen]);

  async function save(key: PiConfigControlKey, value: boolean) {
    if (busy) return;
    const request = ++generation.current;
    setBusy(true);
    setError(null);
    setSaved(false);
    try {
      const snapshot = await piRpcSetConfigControl(key, value);
      if (request === generation.current) {
        setSettings(snapshot.settings);
        setSaved(true);
      }
    } catch (error) {
      if (request === generation.current) setError(String(error));
    } finally {
      if (request === generation.current) setBusy(false);
    }
  }

  function handleControlChange(event: ChangeEvent<HTMLInputElement>) {
    void save(event.currentTarget.name as PiConfigControlKey, event.currentTarget.checked);
  }

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      className="app-settings-section app-settings-section-card"
      aria-labelledby="pi-config-title"
    >
      <h3 id="pi-config-title" className="app-settings-section-title">
        Pi configuration
      </h3>
      <p className="app-setting-description">
        Global Pi configuration, available without an active session. Changes apply to future Pi
        processes; project configuration may override them. Existing sessions are not updated.
        Change active-session thinking using its thinking indicator; Pivan defaults remain above.
      </p>
      {busy && (
        <p role="status">{settings ? "Saving Pi configuration…" : "Loading Pi configuration…"}</p>
      )}
      {settings &&
        (Object.entries(PI_CONFIG_CONTROLS) as [PiConfigControlKey, string][]).map(
          ([key, label]) => (
            <label className="app-setting-row" key={key}>
              <span className="app-setting-copy">
                <span className="app-setting-label">{label}</span>
              </span>
              <input
                type="checkbox"
                checked={settings[key]}
                disabled={busy || !!error}
                name={key}
                onChange={handleControlChange}
              />
            </label>
          ),
        )}
      {error && (
        <div role="alert">
          <p>Could not load or save Pi configuration: {error}</p>
          <button type="button" disabled={busy} onClick={() => void load()}>
            Reload Pi configuration
          </button>
        </div>
      )}
      {saved && !busy && !error && (
        <p role="status">Pi configuration saved. Existing sessions are unchanged.</p>
      )}
    </section>
  );
}
