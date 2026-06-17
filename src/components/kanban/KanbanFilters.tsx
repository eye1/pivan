export function KanbanFilterToggle({
  label,
  ariaLabel = label,
  checked,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="kanban-filter-toggle" data-state={checked ? "on" : "off"}>
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={ariaLabel} />
      <span aria-hidden="true" className="kanban-filter-state">
        {checked ? "✓" : "–"}
      </span>
      <span>{label}</span>
    </label>
  );
}
