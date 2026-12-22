import type { EpicTemplateCatalog } from "../domain/epicTaskTemplates";

type TemplateFeedback = { catalog: EpicTemplateCatalog<unknown>; loading: boolean; error?: string };

export function EpicTaskTemplateFeedback({ catalog, loading, error }: TemplateFeedback) {
  return (
    <>
      {loading ? <p role="status">Loading epic task templates…</p> : null}
      {error ? (
        <p className="modal-error" role="alert">
          Epic templates unavailable: {error}. Fix the folder or reopen Create task to retry;
          built-ins remain available.
        </p>
      ) : null}
      <TemplateDiagnostics label="Epic template diagnostics" diagnostics={catalog.diagnostics} />
    </>
  );
}

export function TemplateDiagnostics({
  label,
  diagnostics,
}: {
  label: string;
  diagnostics: EpicTemplateCatalog<unknown>["diagnostics"];
}) {
  if (!diagnostics.length) return null;
  return (
    <ul className="modal-error-list" aria-label={label}>
      {diagnostics.map(({ relativePath, message }) => (
        <li key={relativePath}>
          {relativePath}: {message}
        </li>
      ))}
    </ul>
  );
}
