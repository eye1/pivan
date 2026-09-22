import { useId } from "react";
import { piRpcSendRaw } from "../../../services/piRpc";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";

/**
 * Settings modal — toggle pi session settings (booleans + thinking level select).
 */
export function SettingsModal({
  settings,
  sessionId,
  thinkingLevels,
  thinkingLevelsUnavailable,
  onClose,
}: {
  settings: Record<string, unknown>;
  sessionId: string;
  thinkingLevels?: readonly string[] | null;
  thinkingLevelsUnavailable?: string | null;
  onClose: () => void;
}) {
  const toggleSetting = (key: string, currentValue: unknown) => {
    const newValue = typeof currentValue === "boolean" ? !currentValue : currentValue;
    void piRpcSendRaw(sessionId, JSON.stringify({ type: "set_setting", key, value: newValue }));
  };

  const availableThinkingLevels = thinkingLevels ?? [];

  const fieldIdPrefix = useId();

  useModalEscapeClose(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card pi-settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pi-settings-title"
        aria-describedby="pi-settings-description"
      >
        <div className="dialog-hero pi-settings-hero">
          <span className="dialog-eyebrow">AI session</span>
          <h2 id="pi-settings-title" className="hero-title modal-title">
            Settings
          </h2>
          <p id="pi-settings-description" className="pi-settings-intro">
            Tune session preferences without leaving the active AI session.
          </p>
        </div>
        <div className="pi-settings-list">
          {Object.entries(settings).map(([key, value]) => {
            if (key === "thinkingLevels") return null;
            const label = key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
            if (typeof value === "boolean") {
              return (
                <label key={key} className="pi-setting-row pi-setting-row-toggle">
                  <span className="pi-setting-copy">
                    <span className="pi-setting-label">{label}</span>
                    <span className="pi-setting-meta">Boolean setting</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={() => toggleSetting(key, value)}
                  />
                </label>
              );
            }
            if (key === "thinkingLevel" && typeof value === "string") {
              const selectId = `${fieldIdPrefix}-${key}`;
              return (
                <label
                  key={key}
                  className="pi-setting-row pi-setting-row-select"
                  htmlFor={selectId}
                >
                  <span className="pi-setting-copy">
                    <span className="pi-setting-label">{label}</span>
                    <span className="pi-setting-meta">Thinking intensity</span>
                  </span>
                  <select
                    id={selectId}
                    value={value}
                    onChange={(e) => toggleSetting(key, e.target.value)}
                    className="pi-setting-select"
                    disabled={availableThinkingLevels.length === 0}
                  >
                    {availableThinkingLevels.includes(value) ? null : (
                      <option value={value}>{value}</option>
                    )}
                    {availableThinkingLevels.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  {availableThinkingLevels.length === 0 ? (
                    <span className="pi-setting-meta">
                      {thinkingLevelsUnavailable ??
                        "Thinking capabilities unavailable; Pi default is safe."}
                    </span>
                  ) : null}
                </label>
              );
            }
            return (
              <div key={key} className="pi-setting-row pi-setting-row-static">
                <span className="pi-setting-copy">
                  <span className="pi-setting-label">{label}</span>
                  <span className="pi-setting-meta">Read-only value</span>
                </span>
                <span className="pi-setting-value">{String(value)}</span>
              </div>
            );
          })}
        </div>
        <div className="artifact-actions modal-actions">
          <button className="secondary-button compact-button" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
