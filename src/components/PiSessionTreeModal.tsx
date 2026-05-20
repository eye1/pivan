import { useMemo } from "react";
import type { TreeEntry } from "../types/piRpc";
import { SelectPickerModal } from "./PiSelectPickerModal";

/**
 * Build a display tree from flattened TreeEntry list.
 * Flattens linear chains (no branching) into single-depth display items.
 */
export function buildTree(entries: TreeEntry[]): Array<TreeEntry & { depth: number; isLast: boolean }> {
  const result: Array<TreeEntry & { depth: number; isLast: boolean }> = [];
  const byParent: Record<string, TreeEntry[]> = {};
  const roots: TreeEntry[] = [];
  for (const e of entries) {
    if (e.parentId && entries.find((x) => x.id === e.parentId)) {
      (byParent[e.parentId] ??= []).push(e);
    } else {
      roots.push(e);
    }
  }
  for (const pid of Object.keys(byParent)) {
    const list = byParent[pid];
    list.forEach((e, i) => {
      (e as TreeEntry & { _isLastChild?: boolean })._isLastChild = i === list.length - 1;
    });
  }

  function walkChain(id: string, depth: number, prefixIsLast: boolean[]): void {
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;
    const children = byParent[entry.id] ?? [];
    const isLast = (entry as TreeEntry & { _isLastChild?: boolean })._isLastChild ?? true;

    // Flatten linear chains: show at current depth if no branching here
    const hasBranching = children.length > 1;
    result.push({ ...entry, depth, isLast });

    if (children.length === 1) {
      // Linear — continue chain at same depth
      walkChain(children[0].id, depth, prefixIsLast);
    } else if (hasBranching) {
      // Branch point — each child starts a new indented branch
      for (const child of children) {
        walkChain(child.id, depth + 1, [...prefixIsLast, isLast]);
      }
    }
    // children.length === 0: leaf, nothing more
  }

  for (const root of roots) {
    walkChain(root.id, 0, []);
  }
  return result;
}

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
