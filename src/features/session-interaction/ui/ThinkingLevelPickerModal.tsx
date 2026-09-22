import { SelectPickerModal } from "./PiSelectPickerModal";

/**
 * Thinking-level picker — wraps SelectPickerModal for the App Settings
 * Default Pi thinking level chooser. Items are the Pi-provided levels (or the
 * safe fallback list when Pi settings are unavailable).
 */
export function ThinkingLevelPickerModal({
  title,
  levels,
  onSelectLevel,
  onClose,
}: {
  title: string;
  levels: readonly string[];
  onSelectLevel: (level: string) => void;
  onClose: () => void;
}) {
  return (
    <SelectPickerModal
      title={title}
      items={levels as string[]}
      filterPlaceholder="Filter thinking levels..."
      renderItem={(item) => <>{String(item)}</>}
      filterMatch={(item, q) => String(item).toLowerCase().includes(q)}
      onSelect={(item) => onSelectLevel(String(item))}
      onClose={onClose}
    />
  );
}
