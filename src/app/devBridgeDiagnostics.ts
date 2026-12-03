import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";
import type { UnknownAction } from "@reduxjs/toolkit";
import { getAboutInfo } from "../services/about";
import { getMemorySnapshot } from "../services/workspace";
import { readBundledPromptTemplate, type PromptTemplateId } from "../services/promptTemplates";
import { observeRenderingStatus } from "../lib/renderingStatus";
import type { AppDispatch, RootState } from "../store/store";
import type { PiRpcSessionState } from "../features/session-interaction/state/piRpcSlice";
import type { selectOpenTabs } from "../features/editor/state/tabsSelectors";
import { getMemoryDiagnosticLifecycleStats } from "../shared/diagnostics/memoryDiagnosticExport";
import { getWebviewOriginIdentity } from "../lib/webviewOrigin";
import {
  buildMemoryDiagnosticExport,
  getMemoryDiagnosticOwnershipStats,
} from "../lib/memoryDiagnosticExport";
import { countVisible, elementBox, isElementHidden } from "./devBridgeDom";

interface DiagnosticsContext {
  activeTabId: string | null;
  cockpitVisible: boolean;
  selectedDiffPath: string | null;
  openTabs: ReturnType<typeof selectOpenTabs>;
  piRpcSessions: Record<string, PiRpcSessionState>;
  registeredCockpitSessionIds: number[];
  cockpitSessionRecords: Record<number, unknown>;
  renderingObservation: { current: AbortController | null };
  dispatch: AppDispatch;
  store: { getState(): RootState };
}

function topCounts(values: string[], limit = 12) {
  const counts = new Map<string, number>();
  values.forEach((value) => counts.set(value, (counts.get(value) ?? 0) + 1));
  return Array.from(counts.entries())
    .sort((left, right) => right[1] - left[1])
    .slice(0, limit)
    .map(([name, count]) => ({ name, count }));
}

function getLifecycleStats(
  piRpcSessions: Record<string, PiRpcSessionState>,
  registeredCockpitSessionIds: number[],
  cockpitSessionRecords: Record<number, unknown>,
) {
  return getMemoryDiagnosticLifecycleStats({
    piRpcSessions,
    registeredCockpitSessionIds,
    cockpitSessionRecords,
  });
}

function getDomStats(lifecycle: ReturnType<typeof getLifecycleStats>) {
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
      sessionRows: countVisible(".pi-entry, .pi-entry-collapsible"),
      generalQuadrants: countVisible(".task-cockpit-general-quadrant"),
      aiTraceCards: countVisible(".task-cockpit-ai-message-card"),
      aiTraceRichSurfaces: countVisible(".task-cockpit-ai-message-rich"),
    },
    piSessions: countVisible(".pi-session"),
    toolOutputViewports: Array.from(
      document.querySelectorAll<HTMLElement>(".pi-session-tool-output"),
    ).map((element) => ({
      ...elementBox(element),
      retainedLines: element.querySelectorAll("[data-output-line]").length,
      firstLine: element.querySelector<HTMLElement>("[data-output-line]")?.dataset.outputLine,
      lastLine: element.querySelector<HTMLElement>("[data-output-line]:last-child")?.dataset
        .outputLine,
    })),
    readOnlyDiffViewers: document.querySelectorAll("[data-testid$='read-only-diff-viewer']").length,
    gitDiffViewers: document.querySelectorAll("[data-testid='git-read-only-diff-viewer']").length,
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

function serializeTabs(openTabs: ReturnType<typeof selectOpenTabs>) {
  return openTabs.map((tab) => ({
    id: tab.id,
    kind: tab.kind,
    path: tab.path,
    name: tab.name,
    isDirty: tab.isDirty,
  }));
}

async function handleRenderingObservation(
  command: Extract<DevBridgeCommand, { type: "get-rendering-status" }>,
  slot: { current: AbortController | null },
): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV)
    return fail("Rendering observation is development-only", { status: "unsupported" });
  if (slot.current) return fail("A rendering observation is already active", { status: "busy" });
  const controller = new AbortController();
  slot.current = controller;
  try {
    return {
      ...(await observeRenderingStatus(
        command,
        {
          getIdentity: getAboutInfo,
          now: () => performance.now(),
          documentState: () => ({
            visibility: document.visibilityState,
            focused: document.hasFocus(),
          }),
          requestFrame:
            typeof window.requestAnimationFrame === "function"
              ? (callback) => window.requestAnimationFrame(callback)
              : undefined,
          cancelFrame: (id) => window.cancelAnimationFrame(id),
          setTimer: (callback, ms) => window.setTimeout(callback, ms),
          clearTimer: (id) => window.clearTimeout(id),
        },
        controller.signal,
      )),
    };
  } finally {
    if (slot.current === controller) slot.current = null;
  }
}

export async function handleDevBridgeDiagnostics(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "dispatch"
        | "get-state"
        | "get-memory"
        | "get-dom-stats"
        | "get-about-info"
        | "get-rendering-status"
        | "get-bundled-prompt"
        | "open-about"
        | "memory-diagnostic-export";
    }
  >,
  context: DiagnosticsContext,
): Promise<DevBridgeResult> {
  const {
    activeTabId,
    cockpitVisible,
    selectedDiffPath,
    openTabs,
    piRpcSessions,
    registeredCockpitSessionIds,
    cockpitSessionRecords,
    renderingObservation,
    dispatch,
    store,
  } = context;
  switch (command.type) {
    case "dispatch": {
      if (!command.action?.type) {
        return fail("dispatch command requires action.type");
      }
      dispatch(command.action as UnknownAction);
      return { ok: true, dispatched: command.action.type };
    }
    case "get-state":
      return {
        ok: true,
        activeTabId,
        cockpitVisible,
        selectedDiffPath,
        tabCount: openTabs.length,
        tabs: serializeTabs(openTabs),
        webview: getWebviewOriginIdentity(window.location),
      };
    case "get-memory":
      return { ok: true, memory: await getMemorySnapshot() };
    case "get-dom-stats":
      return {
        ok: true,
        dom: getDomStats(
          getLifecycleStats(piRpcSessions, registeredCockpitSessionIds, cockpitSessionRecords),
        ),
      };
    case "get-about-info":
      return { ok: true, about: await getAboutInfo() };
    case "get-rendering-status":
      return handleRenderingObservation(command, renderingObservation);
    case "get-bundled-prompt":
      return {
        ok: true,
        template: await readBundledPromptTemplate(command.id as PromptTemplateId),
      };
    case "open-about":
      window.dispatchEvent(new CustomEvent("pivan-dev-bridge-open-about"));
      return { ok: true, opened: "about" };
    case "memory-diagnostic-export": {
      const [about, memory] = await Promise.all([getAboutInfo(), getMemorySnapshot()]);
      const dom = getDomStats(
        getLifecycleStats(piRpcSessions, registeredCockpitSessionIds, cockpitSessionRecords),
      );
      const state = store.getState();
      return {
        ok: true,
        export: buildMemoryDiagnosticExport({
          about,
          memory,
          dom,
          ownership: getMemoryDiagnosticOwnershipStats({
            tabs: state.tabs.byId,
            tabIds: state.tabs.order,
          }),
          webview: getWebviewOriginIdentity(window.location),
          generatedVia: "dev-bridge",
        }),
      };
    }
  }
}
