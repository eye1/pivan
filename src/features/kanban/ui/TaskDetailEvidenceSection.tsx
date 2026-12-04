function evidenceItems(evidence: string | null | undefined): string[] {
  return (evidence ?? "")
    .split(/\r?\n|;\s+/)
    .map((item) => item.trim())
    .filter(Boolean);
}

export function TaskDetailEvidenceSection({
  evidence,
  fallback,
}: {
  evidence: string | null | undefined;
  fallback: string | null | undefined;
}) {
  const items = evidenceItems(evidence);
  return (
    <section className="kanban-detail-section kanban-detail-evidence-section">
      <h3>Evidence</h3>
      <ul className="kanban-detail-field kanban-detail-evidence-list" aria-label="Evidence items">
        {items.length > 0 ? (
          items.map((item, index) => <li key={`${index}:${item}`}>{item}</li>)
        ) : (
          <li className="kanban-branch-muted">
            {fallback?.trim() || "No explicit evidence recorded yet."}
          </li>
        )}
      </ul>
    </section>
  );
}
