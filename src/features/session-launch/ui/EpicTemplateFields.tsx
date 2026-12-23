import {
  BUILT_IN_EPIC_ASSISTANT_TEMPLATES,
  type AssistantTemplateCatalog,
  type EpicAssistantTemplate,
} from "../domain/epicAssistantTemplates";
import type { EpicTemplateCatalog } from "../domain/epicTaskTemplates";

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
  const selected =
    typeof selection === "string"
      ? { id: selection, description: BUILT_IN_EPIC_ASSISTANT_TEMPLATES[selection].description }
      : selection;
  const value = stale ? "__unavailable" : (selected?.id ?? "");
  const description = selected?.description;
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
            {Object.entries(BUILT_IN_EPIC_ASSISTANT_TEMPLATES).map(([id, template]) => (
              <option key={id} value={id} title={template.description}>
                {template.name}
              </option>
            ))}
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
      <EpicTemplateFeedback catalog={catalog} loading={loading} error={error} kind="assistant" />
    </div>
  );
}

export function EpicTemplateFeedback({
  catalog,
  loading,
  error,
  kind,
}: {
  catalog: EpicTemplateCatalog<unknown>;
  loading: boolean;
  error?: string;
  kind: "assistant" | "task";
}) {
  const assistant = kind === "assistant";
  return (
    <>
      {loading ? (
        <p className={assistant ? "modal-help-text" : undefined} role="status">
          Loading epic {kind} templates…
        </p>
      ) : null}
      {error ? (
        <p className="modal-error" role="alert">
          {assistant
            ? `Epic assistant templates unavailable: ${error}. None, Coordinator, and Improvement coordinator are still available.`
            : `Epic templates unavailable: ${error}. Fix the folder or reopen Create task to retry; built-ins remain available.`}
        </p>
      ) : null}
      {catalog.diagnostics.length > 0 ? (
        <ul
          className="modal-error-list"
          aria-label={assistant ? "Assistant template diagnostics" : "Epic template diagnostics"}
        >
          {catalog.diagnostics.map(({ relativePath, message }) => (
            <li key={relativePath}>
              {relativePath}: {message}
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
