import { useAppDispatch, useAppSelector } from "../store/hooks";
import { hideDoneToggled } from "../store/slices/uiPrefsSlice";
import { useModalEscapeClose } from "../hooks/useModalEscapeClose";
import { PiReadinessPanel } from "./PiReadinessPanel";

export function AppSettingsModal({ onClose }: { onClose: () => void }) {
  const dispatch = useAppDispatch();
  const hideDone = useAppSelector((s) => s.uiPrefs.hideDone);

  useModalEscapeClose(onClose);

  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="modal-card app-settings-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-settings-title"
      >
        <div className="app-settings-scroll-body">
          <div className="dialog-hero app-settings-hero">
            <span className="dialog-eyebrow">RepoHub GUI</span>
            <h2 id="app-settings-title" className="hero-title modal-title">
              App Settings
            </h2>
            <p className="app-settings-intro">
              Restart-persistent RepoHub preferences and AI session readiness. Changes apply
              immediately.
            </p>
          </div>

          <section
            className="app-settings-section app-settings-section-card"
            aria-labelledby="app-settings-sidebar-title"
          >
            <h3 id="app-settings-sidebar-title" className="app-settings-section-title">
              Tasks
            </h3>
            <label className="app-setting-row">
              <span className="app-setting-copy">
                <span className="app-setting-label">Hide completed tasks</span>
                <span className="app-setting-description">
                  Keep completed tasks out of the sidebar task list by default.
                </span>
              </span>
              <input
                type="checkbox"
                checked={hideDone}
                onChange={() => dispatch(hideDoneToggled())}
              />
            </label>
          </section>

          <PiReadinessPanel />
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
