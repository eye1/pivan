import type {
  ParsedChecklistDocument,
  ParsedChecklistItem,
  ParsedChecklistSection,
} from "../types";

// Checklist parsing — canonical schema v1.
// With rh-checklist.py guaranteeing the format, we can use exact section
// matching instead of fuzzy heuristics.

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
      currentHeading = headingMatch[1]!.trim();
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

  // Exact section matching with emoji-tolerance
  const whatsLeftSection = sections.find(
    (s) => s.heading === "👉 What's left" || s.heading === "What's left",
  );
  const phasesSection = sections.find((s) => s.heading === "Phases");
  const outputsSection = sections.find((s) => s.heading === "Outputs");
  const dependenciesSection = sections.find((s) => s.heading === "Dependencies");
  const notesSection = sections.find((s) => s.heading === "Notes");
  const goalSection = sections.find((s) => s.heading === "Goal");

  const structuredSections = new Set([
    whatsLeftSection,
    phasesSection,
    outputsSection,
    dependenciesSection,
    notesSection,
    goalSection,
  ]);

  const narrativeSections = sections.filter((s) => !structuredSections.has(s));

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
    hasStructuredSurface:
      whatsLeftSection != null || phasesSection != null || outputsSection != null,
  };
}

/**
 * @deprecated Use exact heading matching. Kept for backward compatibility
 * with external callers that may still rely on this normalization.
 */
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
      const checked = checklistMatch ? checklistMatch[2]!.toLowerCase() === "x" : null;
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

// Phase-heading detection for cockpit section sorting

/** True for headings like "Phase 0: …", "Phase 1 — …", "Phase 2 Title". */
export function isPhaseHeading(heading: string): boolean {
  return /^phase\s+\d/i.test(
    heading
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase(),
  );
}

/**
 * Determine whether a phase section body is fully complete.
 * With canonical format, body contains `- [ ]` / `- [x]` checklist items or
 * emoji/table format (legacy).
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
 * and completed phases sink to the bottom. Non-phase sections stay in place.
 */
export function sortPhaseHeadingSections(
  sections: ParsedChecklistSection[],
): ParsedChecklistSection[] {
  const phaseIndices = sections
    .map((s, i) => (isPhaseHeading(s.heading) ? i : -1))
    .filter((i) => i !== -1);
  if (phaseIndices.length < 2) return sections;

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
