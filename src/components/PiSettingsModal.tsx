import { piRpcSendRaw } from "../services/piRpc";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";

/**
 * Settings modal — toggle pi session settings (booleans + thinking level select).
 */
export function SettingsModal({
  settings,
  sessionId,
  onClose,
}: {
  settings: Record<string, unknown>;
  sessionId: string;
  onClose: () => void;
}) {
  const toggleSetting = (key: string, currentValue: unknown) => {
    const newValue = typeof currentValue === "boolean" ? !currentValue : currentValue;
    void piRpcSendRaw(sessionId, JSON.stringify({ type: "set_setting", key, value: newValue }));
  };

  const thinkingLevels = (settings.thinkingLevels as string[]) ?? [
    "off",
    "minimal",
    "low",
    "medium",
    "high",
    "xhigh",
  ];

  useModalEscapeClose(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card pi-settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pi-settings-title"
      >
        <div id="pi-settings-title" className="hero-title modal-title">
          Settings
        </div>
        <div className="pi-settings-list">
          {Object.entries(settings).map(([key, value]) => {
            if (key === "thinkingLevels") return null;
            const label = key.replace(/([A-Z])/g, " $1").replace(/^./, (s) => s.toUpperCase());
            if (typeof value === "boolean") {
              return (
                <label key={key} className="pi-setting-row">
                  <span className="pi-setting-label">{label}</span>
                  <input
                    type="checkbox"
                    checked={value}
                    onChange={() => toggleSetting(key, value)}
                  />
                </label>
              );
            }
            if (key === "thinkingLevel" && typeof value === "string") {
              return (
                <div key={key} className="pi-setting-row">
                  <span className="pi-setting-label">{label}</span>
                  <select
                    value={value}
                    onChange={(e) => toggleSetting(key, e.target.value)}
                    className="pi-setting-select"
                  >
                    {thinkingLevels.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                </div>
              );
            }
            return (
              <div key={key} className="pi-setting-row">
                <span className="pi-setting-label">{label}</span>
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
