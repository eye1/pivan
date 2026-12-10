import { parseChecklistDocument } from "../../../shared/documents/checklist-parser";
import type { ParsedChecklistItem } from "../../../shared/taskArtifacts";
import { stripMarkdownLinks } from "../../../shared/documents/task-brief-text";

const MAX_ITEM_LENGTH = 110;

function openLeaves(item: ParsedChecklistItem): ParsedChecklistItem[] {
  if (item.children.length > 0) return item.children.flatMap(openLeaves);
  return item.checked === false && !item.cancelled ? [item] : [];
}

function hasCheckableItem(item: ParsedChecklistItem): boolean {
  if (item.children.length > 0) return item.children.some(hasCheckableItem);
  return item.checked !== null && !item.cancelled;
}

function oneLine(text: string) {
  const line = stripMarkdownLinks(text).replace(/\s+/g, " ").trim();
  return line.length <= MAX_ITEM_LENGTH ? line : `${line.slice(0, MAX_ITEM_LENGTH).trimEnd()}…`;
}

/**
 * `Now: <phase> — <first open item>` from the checklist's `## Phases`, `Now: all phases complete`
 * when every item is ticked or cancelled, and null when there are no checkable phase items.
 */
export function deriveTaskNowLine(checklistContent: string | null | undefined): string | null {
  if (!checklistContent) return null;
  const phases = parseChecklistDocument(checklistContent).phases.filter(hasCheckableItem);
  if (phases.length === 0) return null;
  for (const phase of phases) {
    const [firstOpen] = openLeaves(phase);
    if (!firstOpen) continue;
    const heading = oneLine(phase.text);
    return `Now: ${heading ? `${heading} — ` : ""}${oneLine(firstOpen.text)}`;
  }
  return "Now: all phases complete";
}
