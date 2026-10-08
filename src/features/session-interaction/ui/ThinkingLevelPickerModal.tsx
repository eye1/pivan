import { SelectPickerModal } from "./PiSelectPickerModal";

/**
 * Presentation-only picker for thinking choices. The caller distinguishes exact
 * capabilities from unverified preferences; this picker grants no runtime support.
 */
export function ThinkingLevelPickerModal({
  title,
  levels,
  onSelectLevel,
  onClose,
  unavailableMessage,
}: {
  title: string;
  levels: readonly string[];
  onSelectLevel: (level: string) => void;
  onClose: () => void;
  unavailableMessage?: string;
}) {
  return (
    <SelectPickerModal
      title={title}
      items={levels as string[]}
      filterPlaceholder="Filter thinking levels..."
      emptyMessage={unavailableMessage}
      renderItem={(item) => <>{String(item)}</>}
      filterMatch={(item, q) => String(item).toLowerCase().includes(q)}
      onSelect={(item) => onSelectLevel(String(item))}
      onClose={onClose}
    />
  );
}
