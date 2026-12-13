import type { projectTaskDetails } from "../model/taskDetailPresentation";

export function TaskDetailEvidenceSection({
  items,
  muted,
}: ReturnType<typeof projectTaskDetails>["evidence"]) {
  return (
    <section className="kanban-detail-section kanban-detail-evidence-section">
      <h3>Evidence</h3>
      <ul className="kanban-detail-field kanban-detail-evidence-list" aria-label="Evidence items">
        {items.map((item, index) => (
          <li key={`${index}:${item}`} className={muted ? "kanban-branch-muted" : undefined}>
            {item}
          </li>
        ))}
      </ul>
    </section>
  );
}
