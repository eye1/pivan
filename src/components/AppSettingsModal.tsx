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
          <div>
            <div id="app-settings-title" className="hero-title modal-title">
              App Settings
            </div>
            <p className="app-settings-intro">
              Restart-persistent RepoHub GUI preferences. Changes apply immediately.
            </p>
          </div>

          <section className="app-settings-section" aria-labelledby="app-settings-sidebar-title">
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
