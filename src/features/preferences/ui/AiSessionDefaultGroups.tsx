import { useId } from "react";
import { formatPiModelLabel } from "../../../shared/piModel";
import { formatPiThinkingLevelLabel } from "../../../shared/piThinkingLevel";
import type { AiSessionDefaultRole, AiSessionDefaults } from "../../../store/slices/uiPrefsSlice";

const roles = ["planner", "implementation", "epic", "repairCleanup"] as const;
const descriptions: Record<AiSessionDefaultRole, string> = {
  planner: "Plain sessions, Create task and other side sessions, such as reviews.",
  implementation: "Kanban task workers, including automatic starts.",
  epic: "New epic assistants, with any template.",
  repairCleanup:
    "Storage cleanup, harness sync repair, Local Check repair and workspace template repair.",
};
const fields = ["model", "thinking"] as const;
type DefaultField = (typeof fields)[number];

export function AiSessionDefaultGroups({
  defaults,
  labels,
  loadingRole,
  onChoose,
  onClear,
}: {
  defaults: AiSessionDefaults;
  labels: Record<AiSessionDefaultRole, string>;
  loadingRole: AiSessionDefaultRole | null;
  onChoose: (role: AiSessionDefaultRole, field: DefaultField, trigger: HTMLButtonElement) => void;
  onClear: (role: AiSessionDefaultRole, field: DefaultField) => void;
}) {
  const id = useId();
  return (
    <>
      {roles.map((role) => {
        const { model, thinking } = defaults[role];
        const label = labels[role];
        const headingId = `${id}-${role}`;
        return (
          <div
            key={role}
            className="app-settings-section ai-session-default-group"
            role="group"
            aria-labelledby={headingId}
          >
            <h4 id={headingId} className="app-setting-label">
              {label}
            </h4>
            <p className="app-setting-description">{descriptions[role]}</p>
            {fields.map((field) => {
              const isModel = field === "model";
              const fieldLabel = isModel ? "Model" : "Thinking level";
              const controlLabel = `${label} ${fieldLabel.toLowerCase()}`;
              const loading = !isModel && loadingRole === role;
              const valueId = `${headingId}-${field}`;
              return (
                <div key={field} className="app-setting-row app-setting-action-row">
                  <span className="app-setting-label">{fieldLabel}</span>
                  <span className="app-setting-actions">
                    <span className="app-setting-value" id={valueId}>
                      {role === "repairCleanup" && defaults[role][field] === null
                        ? "Same as Planner"
                        : isModel
                          ? model
                            ? formatPiModelLabel(model)
                            : "Use Pi default"
                          : formatPiThinkingLevelLabel(thinking)}
                    </span>
                    <button
                      type="button"
                      className="secondary-button compact-button"
                      aria-label={`Choose ${controlLabel}`}
                      aria-describedby={valueId}
                      aria-disabled={loading || undefined}
                      aria-busy={loading || undefined}
                      onClick={(event) => onChoose(role, field, event.currentTarget)}
                    >
                      {loading ? "Loading…" : "Choose"}
                    </button>
                    <button
                      type="button"
                      className="secondary-button compact-button"
                      aria-label={`Reset ${controlLabel}`}
                      onClick={() => onClear(role, field)}
                      disabled={defaults[role][field] === null}
                    >
                      Reset
                    </button>
                  </span>
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}
