import { useEffect, useRef, useState } from "react";
import {
  getWebInspectorStatus,
  setWebInspectorEnabled,
  type WebInspectorStatus,
} from "../../../services/about";

export function WebInspectorControl() {
  const [status, setStatus] = useState<WebInspectorStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(true);
  const lifetime = useRef({ active: false, pending: true });

  async function acknowledge(
    result: Promise<WebInspectorStatus>,
    scope: { active: boolean; pending: boolean },
  ) {
    try {
      const snapshot = await result;
      if (scope.active) setStatus(snapshot);
    } catch (cause) {
      if (scope.active) {
        setStatus(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (scope.active) {
        scope.pending = false;
        setBusy(false);
      }
    }
  }

  function request(enabled?: boolean) {
    const scope = lifetime.current;
    if (scope.pending) return;
    scope.pending = true;
    setBusy(true);
    setError(null);
    void acknowledge(
      enabled === undefined ? getWebInspectorStatus() : setWebInspectorEnabled(enabled),
      scope,
    );
  }

  useEffect(() => {
    const scope = { active: true, pending: true };
    lifetime.current = scope;
    void getWebInspectorStatus()
      .then((snapshot) => {
        if (scope.active) setStatus(snapshot);
      })
      .catch((cause: unknown) => {
        if (scope.active) setError(cause instanceof Error ? cause.message : String(cause));
      })
      .finally(() => {
        if (scope.active) {
          scope.pending = false;
          setBusy(false);
        }
      });
    return () => {
      scope.active = false;
      // Closing About cancels UI continuations, not an admitted native request.
      // Inspection is explicitly process-lived; reopening reads native truth.
    };
  }, []);

  return (
    <div className="about-section" aria-label="Web Inspector">
      <strong>Web Inspector memory capture</strong>
      <p>
        Off by default. Enable only for trusted local diagnostics: inspection can expose session
        text and secrets, execute code, and add memory overhead. Access lasts until disabled here or
        Pivan exits; closing About does not disable it.
      </p>
      <p aria-live="polite">
        {busy
          ? "Reading native inspection state…"
          : error
            ? `Inspection state unknown: ${error}`
            : !status?.available
              ? (status?.reason ?? "Web Inspector unavailable")
              : status.enabled
                ? "Inspection enabled. In Safari, choose Develop → this Mac → Pivan → the main WebView."
                : "Inspection disabled."}
      </p>
      {status?.available && (
        <button
          className="secondary-button compact-button"
          disabled={busy}
          onClick={() => void request(!status.enabled)}
        >
          {status.enabled ? "Disable Web Inspector" : "Enable Web Inspector"}
        </button>
      )}
      {error && (
        <button
          className="secondary-button compact-button"
          disabled={busy}
          onClick={() => void request()}
        >
          Refresh inspection state
        </button>
      )}
    </div>
  );
}
