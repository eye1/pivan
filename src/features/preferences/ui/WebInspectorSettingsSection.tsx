import { useEffect, useRef, useState } from "react";
import {
  getWebInspectorStatus,
  setWebInspectorEnabled,
  type WebInspectorStatus,
} from "../../../services/about";

const SAFARI_PATH = "In Safari, choose Develop → this Mac → Pivan → the main WebView.";

function failureText(cause: unknown) {
  return cause instanceof Error ? cause.message : String(cause);
}

export function WebInspectorSettingsSection() {
  const [status, setStatus] = useState<WebInspectorStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const lifetime = useRef({ active: false, pending: true });

  function request(enabled?: boolean) {
    const scope = lifetime.current;
    if (scope.pending) return;
    scope.pending = true;
    setBusy(true);
    setError(null);
    settle(
      enabled === undefined ? getWebInspectorStatus() : setWebInspectorEnabled(enabled),
      scope,
    );
  }

  function settle(
    result: Promise<WebInspectorStatus>,
    scope: { active: boolean; pending: boolean },
  ) {
    void result
      .then((snapshot) => {
        if (scope.active) setStatus(snapshot);
      })
      .catch((cause: unknown) => {
        if (scope.active) {
          setStatus(null);
          setError(failureText(cause));
        }
      })
      .finally(() => {
        if (scope.active) {
          scope.pending = false;
          setBusy(false);
        }
      });
  }

  useEffect(() => {
    const scope = { active: true, pending: true };
    lifetime.current = scope;
    settle(getWebInspectorStatus(), scope);
    return () => {
      scope.active = false;
    };
  }, []);

  const toggleable = status?.available === true && !busy;
  const message = busy
    ? "Reading native inspection state…"
    : error
      ? `Inspection state unknown: ${error}`
      : status && !status.available
        ? (status.reason ?? "Web Inspector unavailable")
        : status?.enabled
          ? `Inspection enabled. ${SAFARI_PATH}`
          : "";

  return (
    <section
      className="app-settings-section app-settings-section-card"
      aria-labelledby="web-inspector-title"
    >
      <h3 id="web-inspector-title" className="app-settings-section-title">
        Diagnostics
      </h3>
      <label className="app-setting-row">
        <span className="app-setting-copy">
          <span id="web-inspector-label" className="app-setting-label">
            Web Inspector for heap snapshots
          </span>
          <span id="web-inspector-description" className="app-setting-description">
            Lets Safari inspect this window until you turn it off or quit Pivan; it is off at every
            launch. Can expose session content and run code, so use it only on this Mac.
          </span>
        </span>
        <input
          type="checkbox"
          role="switch"
          aria-labelledby="web-inspector-label"
          aria-describedby="web-inspector-description"
          checked={status?.enabled === true}
          disabled={!toggleable}
          onChange={(event) => request(event.currentTarget.checked)}
        />
      </label>
      {message && (
        <p className="app-setting-description" role="status">
          {message}
        </p>
      )}
      {error && !busy && (
        <div>
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => request()}
          >
            Refresh inspection state
          </button>
        </div>
      )}
    </section>
  );
}
