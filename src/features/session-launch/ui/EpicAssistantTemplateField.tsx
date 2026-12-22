import {
  COORDINATOR_TEMPLATE_ID,
  type AssistantTemplateCatalog,
  type EpicAssistantTemplate,
} from "../domain/epicAssistantTemplates";
import { TemplateDiagnostics } from "./EpicTemplateFeedback";

const COORDINATOR_DESCRIPTION = "Set up a coordinated run across several tasks.";

export function EpicAssistantTemplateField({
  catalog,
  loading,
  error,
  selection,
  stale,
  disabled,
  onChange,
}: {
  catalog: AssistantTemplateCatalog;
  loading: boolean;
  error?: string;
  selection?: EpicAssistantTemplate;
  stale: boolean;
  disabled: boolean;
  onChange: (id: string) => void;
}) {
  const coordinator = selection === COORDINATOR_TEMPLATE_ID;
  const value = stale
    ? "__unavailable"
    : coordinator
      ? COORDINATOR_TEMPLATE_ID
      : (selection?.id ?? "");
  const description = coordinator ? COORDINATOR_DESCRIPTION : selection?.description;
  return (
    <div className="epic-assistant-template-field">
      <label className="modal-label">
        Template
        <span className="epic-assistant-template-select">
          <select
            className="modal-input"
            value={value}
            disabled={disabled}
            aria-describedby={description ? "epic-assistant-template-description" : undefined}
            onChange={(event) => onChange(event.target.value)}
          >
            {stale ? (
              <option value="__unavailable" disabled>
                Unavailable — choose a template
              </option>
            ) : null}
            <option value="">None</option>
            <option value={COORDINATOR_TEMPLATE_ID} title={COORDINATOR_DESCRIPTION}>
              Coordinator
            </option>
            {catalog.templates.map((template) => (
              <option key={template.id} value={template.id} title={template.description}>
                {template.name}
              </option>
            ))}
          </select>
          <span className="filterable-single-select-caret" aria-hidden="true">
            ▾
          </span>
        </span>
      </label>
      {description ? (
        <p id="epic-assistant-template-description" className="modal-help-text">
          {description}
        </p>
      ) : null}
      {loading ? (
        <p className="modal-help-text" role="status">
          Loading epic assistant templates…
        </p>
      ) : null}
      {error ? (
        <p className="modal-error" role="alert">
          Epic assistant templates unavailable: {error}. None and Coordinator are still available.
        </p>
      ) : null}
      <TemplateDiagnostics
        label="Assistant template diagnostics"
        diagnostics={catalog.diagnostics}
      />
    </div>
  );
}
