import type {
  ParsedChecklistDocument,
  ParsedChecklistItem,
  ParsedChecklistSection,
} from "../types";

// Checklist parsing

export function parseChecklistDocument(content: string): ParsedChecklistDocument {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const sections: ParsedChecklistSection[] = [];
  const introLines: string[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  const flushSection = () => {
    if (currentHeading !== null) {
      sections.push({ heading: currentHeading, body: currentBody.join("\n").trim() });
    }
  };

  for (const line of lines) {
    const headingMatch = line.match(/^##\s+(.+)$/);
    if (headingMatch) {
      flushSection();
      currentHeading = headingMatch[1].trim();
      currentBody = [];
      continue;
    }
    if (currentHeading === null) {
      introLines.push(line);
    } else {
      currentBody.push(line);
    }
  }

  flushSection();

  const findSection = (matcher: (normalizedHeading: string) => boolean) =>
    sections.find((section) => matcher(normalizeChecklistHeading(section.heading)));

  const whatsLeftSection = findSection(
    (h) => h.includes("what's left") || h.includes("whats left"),
  );
  const phasesSection = findSection((h) => h === "phases");
  const outputsSection = findSection((h) => h === "outputs");

  const narrativeSections = sections.filter(
    (s) => s !== whatsLeftSection && s !== phasesSection && s !== outputsSection,
  );

  const whatsLeft = parseChecklistSectionItems(whatsLeftSection?.body ?? "");
  const phases = parseChecklistSectionItems(phasesSection?.body ?? "");
  const outputs = parseChecklistSectionItems(outputsSection?.body ?? "");

  return {
    intro: introLines.join("\n").trim(),
    sections,
    whatsLeft,
    phases,
    outputs,
    narrativeSections,
    hasStructuredSurface: whatsLeftSection != null || phases.length > 0 || outputs.length > 0,
  };
}

export function normalizeChecklistHeading(heading: string) {
  return heading
    .replace(/[👉✅🟡🔴🔵☑️☑]/g, "") // eslint-disable-line no-misleading-character-class
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function parseChecklistItems(content: string): ParsedChecklistItem[] {
  const lines = content.split("\n");
  const root: ParsedChecklistItem[] = [];
  const stack: Array<{ indent: number; item: ParsedChecklistItem }> = [];

  for (const rawLine of lines) {
    const line = rawLine.replace(/\t/g, "    ");
    const checklistMatch = line.match(/^(\s*)[-*+]\s+\[( |x|X)\]\s+(.*)$/);
    const bulletMatch = line.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);

    if (checklistMatch || bulletMatch) {
      const indent = (checklistMatch?.[1] ?? bulletMatch?.[1] ?? "").length;
      const text = (checklistMatch?.[3] ?? bulletMatch?.[3] ?? "").trim();
      const checked = checklistMatch ? checklistMatch[2].toLowerCase() === "x" : null;
      const item: ParsedChecklistItem = { text, checked, children: [], kind: "item" };

      while (stack.length > 0 && indent <= stack[stack.length - 1]!.indent) {
        stack.pop();
      }

      if (stack.length === 0) {
        item.sourceIndex = root.length;
        root.push(item);
      } else {
        stack[stack.length - 1]!.item.children.push(item);
      }

      stack.push({ indent, item });
      continue;
    }

    if (line.trim().length === 0) continue;

    const lastItem = stack[stack.length - 1]?.item;
    if (lastItem) {
      lastItem.text = `${lastItem.text} ${line.trim()}`.trim();
    }
  }

  return root;
}

function reindexRootChecklistItems(items: ParsedChecklistItem[]) {
  return items.map((item, index) => ({ ...item, sourceIndex: index }));
}

export function parseChecklistSectionItems(content: string): ParsedChecklistItem[] {
  const lines = content.split("\n");
  const root: ParsedChecklistItem[] = [];
  let freeformLines: string[] = [];
  let currentGroupHeading: string | null = null;
  let currentGroupLines: string[] = [];

  const flushFreeform = () => {
    if (freeformLines.length === 0) return;
    root.push(...parseChecklistItems(freeformLines.join("\n")));
    freeformLines = [];
  };

  const flushGroup = () => {
    if (currentGroupHeading === null) return;
    root.push({
      text: currentGroupHeading,
      checked: null,
      children: parseChecklistItems(currentGroupLines.join("\n")),
      kind: "group",
    });
    currentGroupHeading = null;
    currentGroupLines = [];
  };

  for (const line of lines) {
    const subheadingMatch = line.match(/^#{3,6}\s+(.+)$/);
    if (subheadingMatch) {
      flushFreeform();
      flushGroup();
      currentGroupHeading = subheadingMatch[1]!.trim();
      continue;
    }

    if (currentGroupHeading !== null) {
      currentGroupLines.push(line);
    } else {
      freeformLines.push(line);
    }
  }

  flushFreeform();
  flushGroup();

  return reindexRootChecklistItems(root);
}

export function summarizeChecklistItems(items: ParsedChecklistItem[]) {
  let total = 0;
  let checked = 0;

  const visit = (item: ParsedChecklistItem) => {
    if (item.children.length > 0) {
      item.children.forEach(visit);
      return;
    }
    if (item.checked !== null) {
      total += 1;
      if (item.checked) checked += 1;
    }
  };

  items.forEach(visit);
  return { total, checked };
}

export function isChecklistItemComplete(item: ParsedChecklistItem): boolean {
  if (item.children.length > 0) {
    return item.children.every(isChecklistItemComplete);
  }
  return item.checked === true;
}

export function prioritizeIncompleteItems(items: ParsedChecklistItem[]) {
  const incomplete = items.filter((item) => !isChecklistItemComplete(item));
  const complete = items.filter((item) => isChecklistItemComplete(item));
  return [...incomplete, ...complete];
}

// Phase-heading detection + section-body completion (for ## Phase N headings)

/** True for headings like "Phase 0: …", "Phase 1 — …", "Phase 2 Title". */
export function isPhaseHeading(heading: string): boolean {
  return /^phase\s+\d/i.test(normalizeChecklistHeading(heading));
}

/**
 * Determine whether a checklist section body is fully complete.
 * Supports two formats:
 *   1. Checkbox format  — parses items via parseChecklistSectionItems, checks all complete
 *   2. Emoji/table format — heuristic: body has work items but no 🔴 incomplete marker
 */
export function isSectionBodyComplete(body: string): boolean {
  const items = parseChecklistSectionItems(body);
  if (items.length > 0) {
    return items.every(isChecklistItemComplete);
  }
  // Heuristic for table/emoji format (✅ / 🔴 in cells)
  const hasIncomplete = body.includes("\u{1F534}") || /[-*+]\s+\[ \]/.test(body);
  const hasWorkItems = body.includes("\u2705") || body.includes("\u{1F534}") || /\[.?\]/.test(body);
  return hasWorkItems && !hasIncomplete;
}

/**
 * In cockpit mode, sort ## Phase N sections so incomplete phases come first
 * and completed phases sink to the bottom.  Non-phase sections stay in place.
 */
export function sortPhaseHeadingSections(
  sections: ParsedChecklistSection[],
): ParsedChecklistSection[] {
  const phaseIndices = sections
    .map((s, i) => (isPhaseHeading(s.heading) ? i : -1))
    .filter((i) => i !== -1);
  if (phaseIndices.length < 2) return sections; // nothing to reorder

  const phaseSections = phaseIndices.map((i) => sections[i]!);
  const incomplete = phaseSections.filter((s) => !isSectionBodyComplete(s.body));
  const complete = phaseSections.filter((s) => isSectionBodyComplete(s.body));
  const sorted = [...incomplete, ...complete];

  const result = [...sections];
  phaseIndices.forEach((originalIdx, j) => {
    result[originalIdx] = sorted[j]!;
  });
  return result;
}

export function parsePhaseDisplay(text: string) {
  const match = text.match(/^\*{0,2}Phase\s+([^\s*—–-]+)(?:\s*[-—–:]\s*(.+))?/i);
  if (!match) return { label: null, title: text };
  return {
    label: match[1] ?? null,
    title: match[2]?.trim() || text,
  };
}
