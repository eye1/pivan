import { useMemo } from "react";
import type { TreeEntry } from "../types/piRpc";
import { buildTree } from "../lib/pi";
import { SelectPickerModal } from "./PiSelectPickerModal";

/**
 * Session tree modal — hierarchical session entry picker for forking.
 */
export function SessionTreeModal({
  entries,
  onBranch,
  onClose,
}: {
  entries: TreeEntry[];
  onBranch: (entryId: string) => void;
  onClose: () => void;
}) {
  const tree = useMemo(() => buildTree(entries), [entries]);
  const items = useMemo(
    () =>
      tree.filter((e) => e.type === "message" && (e.role === "user" || e.role === "assistant")),
    [tree],
  );

  return (
    <SelectPickerModal
      title="Session Tree"
      items={items}
      filterPlaceholder="Filter entries..."
      renderItem={(item) => {
        const e = item as (typeof items)[0];
        const prefix = e.depth > 0 ? "  ".repeat(e.depth - 1) + (e.isLast ? "└ " : "├ ") : "";
        return (
          <span className="pi-tree-item" style={{ paddingLeft: `${e.depth * 16}px` }}>
            <span className="pi-tree-prefix">{prefix}</span>
            <span className={`pi-tree-icon pi-tree-icon-${e.role}`}>
              {e.role === "user" ? "👤" : "🤖"}
            </span>
            <span className="pi-tree-text">{e.text}</span>
            {e.isCurrent && <span className="pi-tree-current-label">‹ current</span>}
          </span>
        );
      }}
      filterMatch={(item, q) => {
        const e = item as (typeof items)[0];
        return e.text.toLowerCase().includes(q);
      }}
      onSelect={(item) => {
        const e = item as (typeof items)[0];
        if (!e.isCurrent && !e.isLeaf) onBranch(e.id);
      }}
      onClose={onClose}
    />
  );
}
