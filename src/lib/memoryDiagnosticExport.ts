import type { AboutInfo } from "../services/about";
import type { MemorySnapshot } from "../services/workspace";
import { selectMemoryDisplay } from "./memoryDisplay";
import type { UiProfilerSummary } from "./uiResponsivenessProfiler";
import type { WebviewOriginIdentity } from "./webviewOrigin";

type CountRow = { name: string; count: number };

type CountValueRow = { value: string; count: number };

type MinimalPiRpcSession = {
  activityLog?: unknown[];
  isConnected?: boolean;
  isRunning?: boolean;
  activeQuestion?: unknown;
  error?: unknown;
  status?: string;
};

export type MemoryDiagnosticLifecycleInput = {
  piRpcSessions: Record<string, MinimalPiRpcSession>;
  registeredCockpitSessionIds: number[];
  harnessSessionActivity: Record<number, unknown>;
  cockpitSessionRecords: Record<number, unknown>;
  diffRecordIds: string[];
  diffSessionIndex: Record<number, string[]>;
};

export type MemoryDiagnosticLifecycleStats = ReturnType<typeof getMemoryDiagnosticLifecycleStats>;
type MemoryDiagnosticDomStats = ReturnType<typeof getMemoryDiagnosticDomStats>;

export interface MemoryDiagnosticExportInput {
  about: AboutInfo;
  memory: MemorySnapshot;
  dom?: MemoryDiagnosticDomStats | null;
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

function countNamed(values: string[], limit = 12): CountValueRow[] {
  return topCounts(values, limit).map(({ name, count }) => ({ value: name, count }));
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

function estimatedActivityChars(entry: unknown): number {
  try {
    return JSON.stringify(entry).length;
  } catch {
    return 0;
  }
}

function sessionActivityType(entry: unknown): string {
  return typeof entry === "object" && entry && "type" in entry
    ? String((entry as { type?: unknown }).type ?? "unknown")
    : "unknown";
}

function summarizePiRpcSession(session: MinimalPiRpcSession, index: number) {
  const activityLog = session.activityLog ?? [];
  return {
    ordinal: index + 1,
    status: session.status ?? "unknown",
    isConnected: Boolean(session.isConnected),
    isRunning: Boolean(session.isRunning),
    hasActiveQuestion: Boolean(session.activeQuestion),
    hasError: Boolean(session.error),
    activityLogEntryCount: activityLog.length,
    activityLogEstimatedChars: activityLog.reduce<number>(
      (total, entry) => total + estimatedActivityChars(entry),
      0,
    ),
    activityLogTypeCounts: countNamed(activityLog.map(sessionActivityType), 8),
  };
}

export function getMemoryDiagnosticLifecycleStats(input: MemoryDiagnosticLifecycleInput) {
  const sessions = Object.values(input.piRpcSessions);
  const activityEntries = sessions.flatMap((session) => session.activityLog ?? []);
  return {
    piRpcSessionCount: sessions.length,
    connectedPiRpcSessions: sessions.filter((session) => session.isConnected).length,
    runningPiRpcSessions: sessions.filter((session) => session.isRunning).length,
    activeQuestionCount: sessions.filter((session) => session.activeQuestion).length,
    sessionsWithErrors: sessions.filter((session) => session.error).length,
    registeredCockpitSessionCount: input.registeredCockpitSessionIds.length,
    displayedPiTabCount: input.registeredCockpitSessionIds.length,
    harnessSessionActivityCount: Object.keys(input.harnessSessionActivity).length,
    cockpitSessionRecordCount: Object.keys(input.cockpitSessionRecords).length,
    diffRecordCount: input.diffRecordIds.length,
    diffSessionIndexCount: Object.keys(input.diffSessionIndex).length,
    activityLogEntryCount: activityEntries.length,
    activityLogEstimatedChars: activityEntries.reduce<number>(
      (total, entry) => total + estimatedActivityChars(entry),
      0,
    ),
    activityLogTypeCounts: countNamed(activityEntries.map(sessionActivityType)),
    statusCounts: countNamed(sessions.map((session) => session.status ?? "unknown")),
    sessionSummaries: sessions.map(summarizePiRpcSession),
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

// Defense at the export boundary: older/native test payloads must not leak
// removed fields, including nested process records, into the v2 contract.
function footprintOnly(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(footprintOnly);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/rss|resident/i.test(key))
        .map(([key, item]) => [key, footprintOnly(item)]),
    );
  }
  return value;
}

export function buildMemoryDiagnosticExport(input: MemoryDiagnosticExportInput) {
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const diagnosticFootprintStatus =
    input.memory.diagnosticFootprintStatus ?? input.memory.footprintStatus;
  const diagnosticFootprintCaveat =
    diagnosticFootprintStatus === "available"
      ? "Helper footprint diagnostics were collected separately from the compact primary number."
      : diagnosticFootprintStatus === "not_applicable"
        ? "No WebKit GPU/Networking helper footprint processes were present when diagnostics ran."
        : `Helper footprint diagnostics are partial/unavailable (${diagnosticFootprintStatus || "unknown"}); primary compact footprint may still be valid.`;
  return {
    schemaVersion: "pivan.memory-diagnostic.v2",
    generatedAt,
    generatedVia: input.generatedVia,
    redactionPolicy: {
      promptsTranscriptsToolBodiesFileContents: "excluded",
      activityLog: "counts-and-estimated-character-size-only",
      profilerMetadata: "bounded-and-redacted-by-ui-profiler",
      dom: "counts-classes-and-layout-boxes-only",
      paths: "about/workspace/repo identity paths may be included for operator attribution",
    },
    bounds: {
      profilerLimit: input.profilerLimit ?? null,
      domTopLimit: 12,
      rawPromptContentIncluded: false,
      rawTranscriptContentIncluded: false,
      rawToolContentIncluded: false,
      rawFileContentIncluded: false,
    },
    identity: {
      appName: input.about.appName,
      packageName: input.about.packageName,
      version: input.about.version,
      buildMode: input.about.buildMode,
      commitSha: input.about.commitSha,
      workspaceRoot: input.about.workspaceRoot,
      devInstanceId: input.about.devInstanceId,
      devPort: input.about.devPort,
      bridgePort: input.about.devBridgePort,
      os: input.about.os,
      arch: input.about.arch,
      pid: input.about.pid,
    },
    webview: input.webview ?? null,
    memory: footprintOnly(input.memory) as MemorySnapshot,
    dom: input.dom ?? null,
    profiler: input.profiler ?? null,
    interpretation: {
      primaryMetric: selectMemoryDisplay(input.memory)
        ? "backend + verified WebContent physical footprint"
        : "unknown; complete verified physical footprint unavailable",
      caveats: [
        diagnosticFootprintCaveat,
        "WebKit attribution uses the app PID-domain XPC services, validated before and after native footprint collection. Missing or changed ownership is unavailable, never an approximate total.",
        "Stable WebContent or GPU plateaus are not leak proof without repeated repro growth and settle windows.",
        "Pi child buckets contain counts and identities only, separate from measured WebKit helpers; defunct children indicate reaping cleanup evidence.",
      ],
    },
  };
}
