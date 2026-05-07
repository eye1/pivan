import type {
  EpicSummary,
  FileTreeEntry,
  ParsedChecklistDocument,
  ParsedChecklistItem,
  ParsedChecklistSection,
  ParsedTraceDocument,
  ParsedTraceEntry,
  ProjectTreeNode,
  SidebarView,
  TaskSummary,
  WorkspaceSummary,
} from "./types";
import { SIDEBAR_VIEW_STORAGE_KEY } from "./types";

// ---------------------------------------------------------------------------
// Checklist parsing
// ---------------------------------------------------------------------------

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

  const whatsLeftSection = findSection((h) => h.includes("what's left") || h.includes("whats left"));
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
    hasStructuredSurface: whatsLeft.length > 0 || phases.length > 0 || outputs.length > 0,
  };
}

export function normalizeChecklistHeading(heading: string) {
  return heading
    .replace(/[👉✅🟡🔴🔵☑️☑]/g, "")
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

// ---------------------------------------------------------------------------
// Trace parsing
// ---------------------------------------------------------------------------

export function parseTraceDocument(content: string): ParsedTraceDocument {
  const lines = content.replace(/\r\n/g, "\n").split("\n");
  const entries: ParsedTraceEntry[] = [];
  const introLines: string[] = [];
  let currentHeading: string | null = null;
  let currentBody: string[] = [];

  const flushEntry = () => {
    if (currentHeading !== null) {
      entries.push({ heading: currentHeading, body: currentBody.join("\n").trim(), sourceIndex: entries.length });
    }
  };

  for (const line of lines) {
    const heading = extractTraceEntryHeading(line);
    if (heading) {
      flushEntry();
      currentHeading = heading;
      currentBody = [];
      continue;
    }
    if (currentHeading === null) {
      introLines.push(line);
    } else {
      currentBody.push(line);
    }
  }

  flushEntry();

  return {
    intro: sanitizeTraceIntro(introLines.join("\n")),
    entries,
    hasStructuredSurface: entries.length > 0,
  };
}

export function extractTraceEntryHeading(line: string) {
  const headingMatch = line.match(/^#{2,6}\s+(.+)$/);
  if (!headingMatch) return null;
  const heading = headingMatch[1].trim();
  return isLikelyTraceEntryHeading(heading) ? heading : null;
}

export function isLikelyTraceEntryHeading(heading: string) {
  return /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?\s+—\s+.+$/.test(heading);
}

export function sanitizeTraceIntro(intro: string) {
  return intro
    .split("\n")
    .filter((line) => {
      const trimmed = line.trim();
      return trimmed.length > 0 && !trimmed.startsWith("←") && !trimmed.startsWith("# Trace —");
    })
    .join("\n")
    .trim();
}

export function parseTraceEntryHeading(heading: string) {
  const match = heading.match(/^(\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?)\s+—\s+(.+)$/);
  if (!match) return { timestamp: null, note: heading };
  return { timestamp: match[1], note: match[2] };
}

export function buildNewestFirstTraceEntries(entries: ParsedTraceEntry[]) {
  return [...entries].sort((left, right) => {
    const leftTs = normalizeTraceTimestamp(parseTraceEntryHeading(left.heading).timestamp);
    const rightTs = normalizeTraceTimestamp(parseTraceEntryHeading(right.heading).timestamp);

    if (leftTs && rightTs && leftTs !== rightTs) return rightTs.localeCompare(leftTs);
    if (leftTs && !rightTs) return -1;
    if (!leftTs && rightTs) return 1;
    return right.sourceIndex - left.sourceIndex;
  });
}

export function normalizeTraceTimestamp(timestamp: string | null) {
  if (!timestamp) return null;
  return timestamp.length === 10 ? `${timestamp} 00:00` : timestamp;
}

// ---------------------------------------------------------------------------
// Path & file helpers
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Phase-heading detection + section-body completion (for ## Phase N headings)
// ---------------------------------------------------------------------------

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
export function sortPhaseHeadingSections(sections: ParsedChecklistSection[]): ParsedChecklistSection[] {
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

export function isChecklistPath(path: string) {
  return path.toLowerCase().endsWith("/checklist.md") || path.toLowerCase() === "checklist.md";
}

export function isTracePath(path: string) {
  return path.toLowerCase().endsWith("/trace.md") || path.toLowerCase() === "trace.md";
}

export function inferLanguage(path: string) {
  const extension = path.split(".").pop()?.toLowerCase();
  switch (extension) {
    case "ts":
    case "tsx": return "typescript";
    case "js":
    case "jsx": return "javascript";
    case "json": return "json";
    case "md": return "markdown";
    case "rs": return "rust";
    case "css": return "css";
    case "html": return "html";
    case "yml":
    case "yaml": return "yaml";
    default: return "plaintext";
  }
}

export function joinPath(parent: string, child: string) {
  return parent.endsWith("/") ? `${parent}${child}` : `${parent}/${child}`;
}

export function dirnamePath(path: string) {
  const trimmed = path.replace(/\/$/, "");
  const lastSlashIndex = trimmed.lastIndexOf("/");
  return lastSlashIndex > 0 ? trimmed.slice(0, lastSlashIndex) : trimmed;
}

export function isImagePath(path: string) {
  const extension = path.split(".").pop()?.toLowerCase() ?? "";
  return ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "ico"].includes(extension);
}

export function isTextPreviewPath(path: string) {
  const name = path.split("/").pop()?.toLowerCase() ?? "";
  const extension = name.includes(".") ? name.split(".").pop()?.toLowerCase() ?? "" : "";

  if ([
    "dockerfile", "makefile", "readme", "license", "procfile", ".gitignore", ".gitattributes",
    ".gitmodules", ".editorconfig", ".npmrc", ".nvmrc", ".prettierignore", ".prettierrc",
    ".prettierrc.json", ".prettierrc.js", ".eslintrc", ".eslintrc.js", ".eslintrc.cjs",
    ".eslintrc.json", ".env",
  ].includes(name)) return true;

  if (name.startsWith(".env.")) return true;

  return [
    "md", "txt", "log", "js", "jsx", "ts", "tsx", "mjs", "cjs", "json", "jsonc", "rs",
    "css", "scss", "sass", "less", "html", "htm", "xml", "svg", "yml", "yaml", "toml",
    "ini", "conf", "cfg", "sh", "bash", "zsh", "fish", "sql", "graphql", "gql", "py",
    "java", "kt", "kts", "go", "rb", "php", "c", "h", "cc", "cpp", "cxx", "hpp",
    "swift", "gradle", "properties", "csv", "lock",
  ].includes(extension);
}

export function isExternalUrl(value: string) {
  return /^https?:\/\//i.test(value);
}

export function normalizePath(path: string) {
  const isAbsolute = path.startsWith("/");
  const segments = path.split("/");
  const normalized: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === ".") continue;
    if (segment === "..") { normalized.pop(); continue; }
    normalized.push(segment);
  }

  return `${isAbsolute ? "/" : ""}${normalized.join("/")}`;
}

export function resolveMarkdownPath(baseFilePath: string, target: string | null | undefined) {
  const href = target?.trim();
  if (!href || href.startsWith("#") || isExternalUrl(href)) return href ?? null;

  const [pathWithoutHash] = href.split("#");
  const [pathWithoutQuery] = pathWithoutHash.split("?");
  if (!pathWithoutQuery) return null;

  if (pathWithoutQuery.startsWith("/")) return normalizePath(pathWithoutQuery);
  return normalizePath(joinPath(dirnamePath(baseFilePath), pathWithoutQuery));
}


export function normalizeNewFileName(name: string | null | undefined, extension: "md" | "txt") {
  const trimmed = name?.trim();
  if (!trimmed) return null;
  return trimmed.toLowerCase().endsWith(`.${extension}`) ? trimmed : `${trimmed}.${extension}`;
}

export function buildTabId(path: string, source: string) {
  return `${source}:${path}`;
}

export function isNewGitStatus(status: string) {
  return status === "??" || status.includes("A");
}

// ---------------------------------------------------------------------------
// Epic & task status helpers
// ---------------------------------------------------------------------------

export function isOngoingEpic(epic: EpicSummary) {
  const status = epic.statusText?.toLowerCase() ?? "";
  return status.includes("ongoing") || status.startsWith("🔵 active");
}

export function isCompletedEpic(epic: EpicSummary) {
  const status = epic.statusText?.toLowerCase() ?? "";
  return status.startsWith("✅") || status.includes("done") || status.startsWith("❌") || status.includes("cancelled");
}

export function filterVisibleTasks(tasks: TaskSummary[], hideDone: boolean) {
  return hideDone ? tasks.filter((task) => !isDoneTask(task)) : tasks;
}

export function groupTasksByStatus(tasks: TaskSummary[]) {
  return {
    todo: tasks.filter(isTodoTask),
    active: tasks.filter(isActiveTask),
    done: tasks.filter(isDoneTask),
  };
}

export function computeEpicProgressPercent(tasks: TaskSummary[]) {
  if (tasks.length === 0) return 0;
  const total = tasks.reduce((sum, task) => sum + normalizeTaskProgressPercent(task), 0);
  return Math.round(total / tasks.length);
}

export function normalizeTaskProgressPercent(task: TaskSummary) {
  if (typeof task.progressPercent === "number") return task.progressPercent;
  if (isDoneTask(task)) return 100;
  if (isActiveTask(task)) return 50;
  return 0;
}

export function isTodoTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return !status || status.startsWith("🔴") || status.startsWith("🔵") || status.includes("todo") || status.includes("proposed");
}

export function isActiveTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return status.startsWith("🟡") || status.includes("in progress") || status.includes("active") || status.includes("blocked");
}

export function isDoneTask(task: TaskSummary) {
  const status = task.statusText?.toLowerCase() ?? "";
  return status.startsWith("✅") || status.startsWith("❌") || status.includes("cancelled");
}

export function compactStatus(statusText: string | null) {
  if (!statusText) return "Unknown";
  if (statusText.startsWith("✅")) return "Done";
  if (statusText.startsWith("🟡")) return "Active";
  if (statusText.startsWith("🔴")) return "Todo";
  if (statusText.startsWith("🔵")) return "Proposed";
  if (statusText.startsWith("❌")) return "Cancelled";
  return statusText;
}

export function statusToneClass(statusText: string | null) {
  if (!statusText) return "neutral";
  if (statusText.startsWith("✅")) return "done";
  if (statusText.startsWith("🟡")) return "active";
  if (statusText.startsWith("🔴")) return "todo";
  if (statusText.startsWith("🔵")) return "proposed";
  return "neutral";
}

// ---------------------------------------------------------------------------
// Project tree helpers
// ---------------------------------------------------------------------------

export function buildProjectTree(
  entries: FileTreeEntry[],
  directoryEntries: Record<string, FileTreeEntry[]>,
): ProjectTreeNode[] {
  return entries.map((entry) => ({
    id: entry.path,
    name: entry.name,
    path: entry.path,
    isDirectory: entry.isDirectory,
    isFile: entry.isFile,
    children: entry.isDirectory ? buildProjectTree(directoryEntries[entry.path] ?? [], directoryEntries) : [],
  }));
}

export function findProjectTreeNode(data: ProjectTreeNode[], id: string): ProjectTreeNode | null {
  for (const node of data) {
    if (node.id === id) return node;
    const childMatch = findProjectTreeNode(node.children, id);
    if (childMatch) return childMatch;
  }
  return null;
}

export function buildAncestorPaths(rootPath: string, targetPath: string) {
  if (!targetPath.startsWith(rootPath)) return [rootPath];

  const relativePath = targetPath.slice(rootPath.length).replace(/^\//, "");
  if (!relativePath) return [rootPath];

  const segments = relativePath.split("/").filter(Boolean);
  const ancestors = [rootPath];
  let currentPath = rootPath;

  for (const segment of segments) {
    currentPath = joinPath(currentPath, segment);
    ancestors.push(currentPath);
  }

  return ancestors;
}

export function findTaskForPath(summary: WorkspaceSummary, taskPath: string) {
  for (const epic of summary.epics) {
    const task = epic.tasks.find((item) => item.path === taskPath);
    if (task) return { epic, task };
  }
  return null;
}

export function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

// ---------------------------------------------------------------------------
// Terminal helpers
// ---------------------------------------------------------------------------

export function resolveTerminalCwd(
  workspaceRoot: string | null,
  _activeFilePath: string | null,
  _selectedTaskPath: string | null,
) {
  return workspaceRoot;
}

export function formatTerminalSessionLabel(sessionId: number) {
  return `Session ${sessionId}`;
}

// ---------------------------------------------------------------------------
// localStorage helpers
// ---------------------------------------------------------------------------

export function readStoredBoolean(key: string, fallback: boolean) {
  const value = localStorage.getItem(key);
  if (value === "true") return true;
  if (value === "false") return false;
  return fallback;
}

export function readStoredNumber(key: string, fallback: number) {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function readStoredSidebarView(): SidebarView {
  const stored = localStorage.getItem(SIDEBAR_VIEW_STORAGE_KEY);
  return stored === "project" || stored === "tasks" || stored === "diff" ? stored : "tasks";
}

export function readStoredCockpitRailPanel(): "checklist" | "trace" {
  const stored = localStorage.getItem("repohub-gui.cockpit-rail-panel");
  return stored === "trace" ? "trace" : "checklist";
}

