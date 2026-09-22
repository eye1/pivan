export function KanbanFilterToggle({
  label,
  ariaLabel = label,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}) {
  return (
    <label
      className="kanban-filter-toggle"
      data-state={checked ? "on" : "off"}
      data-disabled={disabled ? "true" : "false"}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={onChange}
        aria-label={ariaLabel}
      />
      <span aria-hidden="true" className="kanban-filter-state">
        {checked ? "✓" : "–"}
      </span>
      <span>{label}</span>
    </label>
  );
}
