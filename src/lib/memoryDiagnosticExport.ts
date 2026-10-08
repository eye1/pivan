import type { AboutInfo } from "../services/about";
import type { MemorySnapshot } from "../services/workspace";
import type { UiProfilerSummary } from "./uiResponsivenessProfiler";
import type { WebviewOriginIdentity } from "./webviewOrigin";

import { projectMemoryDiagnosticExport } from "../shared/diagnostics/memoryDiagnosticExport";
import type { MemoryDiagnosticLifecycleStats } from "../shared/diagnostics/memoryDiagnosticExport";
export { getMemoryDiagnosticLifecycleStats } from "../shared/diagnostics/memoryDiagnosticExport";
export type { MemoryDiagnosticLifecycleStats } from "../shared/diagnostics/memoryDiagnosticExport";

import {
  projectMemoryOwnership,
  type MemoryOwnershipInput,
  type MemoryOwnershipStats,
} from "../shared/diagnostics/memoryOwnership";
import { getPiRpcListenerCounts } from "../services/piRpcEvents";
import { getPiRpcPendingResponseWaitCount } from "../services/piRpc";
import { getPiRpcPendingMutationSessionCount } from "../services/piRpcMutations";

/** Sample once on explicit export; retains no extra buffer/request references. */
export function getMemoryDiagnosticOwnershipStats(input: MemoryOwnershipInput) {
  return projectMemoryOwnership(input, {
    ...getPiRpcListenerCounts(),
    pendingResponseWaits: getPiRpcPendingResponseWaitCount(),
    pendingMutationSessions: getPiRpcPendingMutationSessionCount(),
  });
}

type CountRow = { name: string; count: number };
type MemoryDiagnosticDomStats = ReturnType<typeof getMemoryDiagnosticDomStats>;

export interface MemoryDiagnosticExportInput {
  about: AboutInfo;
  memory: MemorySnapshot;
  dom?: MemoryDiagnosticDomStats | null;
  ownership?: MemoryOwnershipStats | null;
  profiler?: UiProfilerSummary | null;
  webview?: WebviewOriginIdentity | null;
  generatedAt?: string;
  generatedVia: "about-dialog" | "dev-bridge" | "script";
  profilerLimit?: number;
}

function topCounts(values: string[], limit = 12): CountRow[] {
  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

function isElementHidden(element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true") return true;
  const style = window.getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden";
}

function countVisible(selector: string) {
  const elements = Array.from(document.querySelectorAll<HTMLElement>(selector));
  const hidden = elements.filter(isElementHidden).length;
  return { total: elements.length, visible: elements.length - hidden, hidden };
}

function elementBox(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return {
    className: element.className,
    visible: !isElementHidden(element),
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

export function getMemoryDiagnosticDomStats(lifecycle: MemoryDiagnosticLifecycleStats) {
  const allElements = Array.from(document.querySelectorAll<HTMLElement>("*"));
  const classNames = allElements.flatMap((element) => Array.from(element.classList));
  const details = Array.from(document.querySelectorAll<HTMLDetailsElement>("details"));
  return {
    totalElements: allElements.length,
    hiddenElements: allElements.filter(isElementHidden).length,
    details: {
      total: details.length,
      open: details.filter((element) => element.open).length,
      closed: details.filter((element) => !element.open).length,
    },
    summaries: document.querySelectorAll("summary").length,
    preElements: document.querySelectorAll("pre").length,
    codeElements: document.querySelectorAll("code").length,
    tabPanels: document.querySelectorAll(".tab-panel-inner").length,
    activeTabPanels: document.querySelectorAll(".tab-panel-inner.is-active").length,
    inactiveTabPanels: document.querySelectorAll(".tab-panel-inner.is-inactive").length,
    cockpit: {
      visible: Boolean(document.querySelector(".task-cockpit-surface")),
      activeTab: document.querySelector(".task-cockpit-tab.active")?.textContent?.trim() ?? null,
      tabPanelClass:
        document.querySelector<HTMLElement>(".task-cockpit-tab-panel")?.className ?? null,
      sessionRows: countVisible(".pi-entry, .pi-entry-collapsible, .task-cockpit-turn-card"),
      generalQuadrants: countVisible(".task-cockpit-general-quadrant"),
      aiTraceCards: countVisible(".task-cockpit-ai-message-card"),
      aiTraceRichSurfaces: countVisible(".task-cockpit-ai-message-rich"),
      diffPane: countVisible(".task-cockpit-diff-pane"),
    },
    piSessions: countVisible(".pi-session"),
    readOnlyDiffViewers: document.querySelectorAll("[data-testid$='read-only-diff-viewer']").length,
    gitDiffViewers: document.querySelectorAll("[data-testid='git-read-only-diff-viewer']").length,
    agentDiffViewers: document.querySelectorAll("[data-testid='agent-read-only-diff-viewer']")
      .length,
    reactDiffTables: document.querySelectorAll("table").length,
    markdownPreviews: Array.from(
      document.querySelectorAll<HTMLElement>(".markdown-preview, .markdown-preview-wrapper"),
    ).map(elementBox),
    editorSurfaces: Array.from(
      document.querySelectorAll<HTMLElement>(
        ".editor-surface, .monaco-editor, .markdown-preview-wrapper, [data-testid$='read-only-diff-viewer']",
      ),
    ).map(elementBox),
    lifecycle,
    styleTags: document.querySelectorAll("style").length,
    emotionStyleTags: document.querySelectorAll("style[data-emotion]").length,
    topTags: topCounts(allElements.map((element) => element.tagName.toLowerCase())),
    topClasses: topCounts(classNames),
  };
}

export function buildMemoryDiagnosticExport(input: MemoryDiagnosticExportInput) {
  return projectMemoryDiagnosticExport({
    ...input,
    generatedAt: input.generatedAt ?? new Date().toISOString(),
  });
}
