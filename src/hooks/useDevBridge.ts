import { seedSchedulerSmoke } from "../lib/schedulerObservations";
import { probeVelocityChart } from "../app/devBridgeVelocity";
import { useEffect, useLayoutEffect, useRef } from "react";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import type { UnknownAction } from "@reduxjs/toolkit";
import { captureSelfScreenshot } from "../lib/captureSelfScreenshot";
import {
  onDevBridgeCommand,
  reportDevBridgeResult,
  type DevBridgeCommand,
  type DevBridgeResult,
} from "../services/devBridgeEvents";
import { getAboutInfo } from "../services/about";
import { observeRenderingStatus } from "../lib/renderingStatus";
import { readWorkspacePromptTemplate, type PromptTemplateId } from "../services/promptTemplates";
import { getMemorySnapshot, selectWorkspaceRoot } from "../services/workspace";
import { getWorkspaceGitBackground, setWorkspaceAutoSync } from "../services/git";
import { setGitBackgroundProjectionConnected } from "../features/git/commands";
import { refreshWorkspaceSummary } from "../features/workspace";
import { applyWorkspaceAutoSync } from "../store/thunks/workspaceAutoSyncThunks";
import { useAppDispatch, useAppSelector, useAppStore } from "../store/hooks";
import type { PiRpcSessionState } from "../features/session-interaction/state/piRpcSlice";
import { getMemoryDiagnosticLifecycleStats } from "../shared/diagnostics/memoryDiagnosticExport";
import { selectCockpitVisible } from "../store/selectors/uiPrefsSelectors";
import { selectActiveTabId, selectOpenTabs } from "../features/editor/state/tabsSelectors";
import { selectSelectedDiffPath } from "../features/git/state/gitSelectors";
import { gitDiffTabOpened, userTabClosed } from "../features/editor/state/tabsSlice";
import { userToggleCockpit } from "../features/editor/commands";
import { getWebviewOriginIdentity } from "../lib/webviewOrigin";
import {
  getUiResponsivenessProfilerSummary,
  resetUiResponsivenessProfiler,
  setUiResponsivenessProfilerEnabled,
} from "../lib/uiResponsivenessProfiler";
import {
  buildMemoryDiagnosticExport,
  getMemoryDiagnosticOwnershipStats,
} from "../lib/memoryDiagnosticExport";

function arrowFocusError(key: unknown, requireFocus: unknown, target: HTMLElement): string | null {
  if (key !== "ArrowUp" && key !== "ArrowDown")
    return "press-arrow-selector requires ArrowUp or ArrowDown";
  if (requireFocus !== undefined && typeof requireFocus !== "boolean") {
    return "press-arrow-selector requireFocus must be boolean";
  }
  return requireFocus && document.activeElement !== target
    ? "press-arrow-selector target is not the active element"
    : null;
}

async function captureProtectedReport(expectedInstance: string): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV) return fail("Protected report smoke is development-only");
  const about = await getAboutInfo();
  if (
    !expectedInstance ||
    about.devInstanceId !== expectedInstance ||
    about.buildMode !== "development"
  )
    return fail("Protected report smoke instance mismatch");
  const report = document.querySelector<HTMLElement>(".remote-ci-details");
  const button = report
    ?.closest('[role="dialog"]')
    ?.querySelector<HTMLButtonElement>(".status-details-footer .status-details-copy-btn");
  if (!report || !button) return fail("Open the current Remote CI report before copying");
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  let clipboard: string | null = null;
  try {
    // One explicit synthetic Copy; no native clipboard reads/writes or private history.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          clipboard = text;
        },
      },
    });
    button.click();
    await Promise.resolve();
    return {
      ok: clipboard !== null,
      interaction: "synthetic Copy owner with intercepted writeText; not native clipboard",
      clipboard,
      text: report.textContent,
      attributes: Array.from(report.querySelectorAll("*")).flatMap((node) =>
        Array.from(node.attributes).map((attribute) => [attribute.name, attribute.value]),
      ),
      collapsedLists: report.querySelectorAll("details").length,
      aria: document.querySelector(".workspace-ci-indicator--remote")?.getAttribute("aria-label"),
      rows: Array.from(report.querySelectorAll<HTMLElement>(".remote-ci-branch")).map((row) => ({
        repository: row.querySelector("strong")?.textContent,
        branchResult: row.children[1]?.textContent,
        checkedAt: row.querySelector("time")?.getAttribute("datetime") ?? null,
        links: Array.from(row.querySelectorAll("a")).map((link) => link.href),
        width: row.getBoundingClientRect().width,
        scrollWidth: row.scrollWidth,
      })),
    };
  } finally {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
}

const DEFAULT_WAIT_TIMEOUT_MS = 5_000;
const WAIT_POLL_MS = 50;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function selectorTarget(selector: string, index = 0): HTMLElement | null {
  return document.querySelectorAll<HTMLElement>(selector).item(index);
}

function pageText(selector?: string): string {
  const root = selector ? document.querySelector<HTMLElement>(selector) : document.body;
  const visibleText = root?.innerText ?? "";
  return visibleText || root?.textContent || "";
}

function setInputValue(target: HTMLElement, value: string): boolean {
  if (target instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(target, value);
  } else if (target instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(target, value);
  } else if (target instanceof HTMLSelectElement) {
    if (
      target.disabled ||
      !Array.from(target.options).some((option) => option.value === value && !option.disabled)
    )
      return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    setter?.call(target, value);
  } else {
    return false;
  }
  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function scrollSelector(
  command: Extract<DevBridgeCommand, { type: "scroll-selector" }>,
): DevBridgeResult {
  if (!command.selector) return fail("scroll-selector requires selector");
  const index = command.index ?? 0;
  const target = selectorTarget(command.selector, index);
  if (!target)
    return fail("scroll-selector target not found", { selector: command.selector, index });
  if (command.wheelDeltaY !== undefined) {
    if (!Number.isFinite(command.wheelDeltaY)) return fail("wheelDeltaY must be finite");
    target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: command.wheelDeltaY }));
  }
  if (typeof command.scrollTop === "number") target.scrollTop = command.scrollTop;
  if (typeof command.scrollLeft === "number") target.scrollLeft = command.scrollLeft;
  target.dispatchEvent(new Event("scroll", { bubbles: true }));
  return {
    ok: true,
    selector: command.selector,
    index,
    ...elementBox(target),
    scrollLeft: target.scrollLeft,
    syntheticWheel: command.wheelDeltaY !== undefined,
    documentVisibility: document.visibilityState,
  };
}

function bytesFromBase64(dataBase64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(dataBase64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function dispatchTestImagePaste(
  target: HTMLElement,
  name = "pivan-smoke.png",
  mimeType = "image/png",
  dataBase64 = "iVBORw0KGgo=",
  clipboardText = "",
): { defaultPrevented: boolean; value: string } | null {
  if (!(target instanceof HTMLTextAreaElement)) return null;
  const file = new File([bytesFromBase64(dataBase64)], name, { type: mimeType });
  const item = {
    kind: "file",
    type: mimeType,
    getAsFile: () => file,
  };
  const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    configurable: true,
    value: { items: [item], files: [file], getData: () => clipboardText },
  });
  target.dispatchEvent(event);
  return { defaultPrevented: event.defaultPrevented, value: target.value };
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (predicate()) return true;
    await sleep(WAIT_POLL_MS);
  }
  return predicate();
}

function topCounts(values: string[], limit = 12) {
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

async function getWindowBounds() {
  const appWindow = getCurrentWindow();
  const [position, size] = await Promise.all([appWindow.outerPosition(), appWindow.outerSize()]);
  return {
    x: position.x,
    y: position.y,
    width: size.width,
    height: size.height,
  };
}

async function setWindowBounds(command: Extract<DevBridgeCommand, { type: "set-window-bounds" }>) {
  const appWindow = getCurrentWindow();
  if (typeof command.width === "number" && typeof command.height === "number") {
    await appWindow.setSize(new PhysicalSize(command.width, command.height));
  }
  if (typeof command.x === "number" && typeof command.y === "number") {
    await appWindow.setPosition(new PhysicalPosition(command.x, command.y));
  }
  await sleep(250);
  return getWindowBounds();
}

function getLifecycleStats(
  piRpcSessions: Record<string, PiRpcSessionState>,
  registeredCockpitSessionIds: number[],
  harnessSessionActivity: Record<number, unknown>,
  cockpitSessionRecords: Record<number, unknown>,
  diffRecordIds: string[],
  diffSessionIndex: Record<number, string[]>,
) {
  return getMemoryDiagnosticLifecycleStats({
    piRpcSessions,
    registeredCockpitSessionIds,
    harnessSessionActivity,
    cockpitSessionRecords,
    diffRecordIds,
    diffSessionIndex,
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
      sessionRows: countVisible(".pi-entry, .pi-entry-collapsible, .task-cockpit-turn-card"),
      generalQuadrants: countVisible(".task-cockpit-general-quadrant"),
      aiTraceCards: countVisible(".task-cockpit-ai-message-card"),
      aiTraceRichSurfaces: countVisible(".task-cockpit-ai-message-rich"),
      diffPane: countVisible(".task-cockpit-diff-pane"),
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

function serializeTabs(openTabs: ReturnType<typeof selectOpenTabs>) {
  return openTabs.map((tab) => ({
    id: tab.id,
    kind: tab.kind,
    path: tab.path,
    name: tab.name,
    isDirty: tab.isDirty,
  }));
}

function selectElementText(target: HTMLElement, text?: string): string | null {
  const selection = window.getSelection();
  if (!selection) {
    return null;
  }

  const range = document.createRange();
  if (text) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.textContent ?? "";
      const start = value.indexOf(text);
      if (start >= 0) {
        range.setStart(node, start);
        range.setEnd(node, start + text.length);
        selection.removeAllRanges();
        selection.addRange(range);
        return text;
      }
      node = walker.nextNode();
    }
    return null;
  }

  range.selectNodeContents(target);
  selection.removeAllRanges();
  selection.addRange(range);
  return selection.toString();
}

function fail(message: string, extra: Record<string, unknown> = {}): DevBridgeResult {
  console.warn(`[dev-bridge] ${message}`, extra);
  return { ok: false, error: message, ...extra };
}

async function handleGitBackgroundSmoke(
  command: Extract<DevBridgeCommand, { type: "git-background-smoke" }>,
  store: ReturnType<typeof useAppStore>,
  dispatch: ReturnType<typeof useAppDispatch>,
): Promise<DevBridgeResult> {
  if (!import.meta.env.DEV) return fail("Git background smoke is development-only");
  if (command.action === "disconnect" || command.action === "reconnect") {
    await setGitBackgroundProjectionConnected(command.action === "reconnect");
  } else if (command.action === "preference") {
    if (!command.workspaceRoot || typeof command.enabled !== "boolean")
      return fail("Preference smoke requires root and enabled");
    await setWorkspaceAutoSync(command.workspaceRoot, command.enabled);
    await dispatch(applyWorkspaceAutoSync()).unwrap();
  } else if (command.action === "select") {
    if (!command.workspaceRoot) return fail("Selection smoke requires root");
    await selectWorkspaceRoot(command.workspaceRoot);
    await dispatch(refreshWorkspaceSummary()).unwrap();
  } else if (command.action !== "snapshot") return fail("Unknown Git smoke action");
  return {
    ok: true,
    native: await getWorkspaceGitBackground(),
    projected: store.getState().git.nativeBackground,
  };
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

export function useDevBridge() {
  const store = useAppStore();
  const dispatch = useAppDispatch();
  const cockpitVisible = useAppSelector(selectCockpitVisible);
  const activeTabId = useAppSelector(selectActiveTabId);
  const openTabs = useAppSelector(selectOpenTabs);
  const selectedDiffPath = useAppSelector(selectSelectedDiffPath);
  const piRpcSessions = useAppSelector((state) => state.piRpc.sessions);
  const registeredCockpitSessionIds = useAppSelector((state) => state.harness.piRpcSessionIds);
  const harnessSessionActivity = useAppSelector((state) => state.harness.sessionActivity);
  const cockpitSessionRecords = useAppSelector((state) => state.sessions.byId);
  const diffRecordIds = useAppSelector((state) => state.diffRecords.order);
  const diffSessionIndex = useAppSelector((state) => state.diffRecords.bySessionId);

  const renderingObservation = useRef<AbortController | null>(null);
  const commandHandler = useRef<
    ((command: DevBridgeCommand) => Promise<DevBridgeResult | null>) | null
  >(null);

  // Keep committed snapshot reads current without leaving a native-listener gap on each fact update.
  useLayoutEffect(() => {
    const handleCommand = async (command: DevBridgeCommand): Promise<DevBridgeResult | null> => {
      switch (command.type) {
        case "dispatch": {
          if (!command.action?.type) {
            return fail("dispatch command requires action.type");
          }
          dispatch(command.action as UnknownAction);
          return { ok: true, dispatched: command.action.type };
        }
        case "open-cockpit":
          if (!cockpitVisible) void dispatch(userToggleCockpit());
          return { ok: true, cockpitVisible: true };
        case "toggle-cockpit":
          void dispatch(userToggleCockpit());
          return { ok: true, toggled: "cockpit" };
        case "open-pi-session":
        case "close-pi-session":
        case "send-pi-input":
          // PiSessionShellProvider owns Pi session shell state, so these commands report there.
          return null;
        case "open-pi-auth-dialog": {
          window.dispatchEvent(
            new CustomEvent("pivan-dev-bridge-open-pi-auth-dialog", {
              detail: {
                mode: command.mode === "logout" ? "logout" : "login",
                providerRef: command.providerRef,
              },
            }),
          );
          return { ok: true, opened: "pi-auth-dialog" };
        }
        case "focus-selector":
        case "press-escape-selector":
        case "press-arrow-selector": {
          const { selector, type } = command;
          const index = command.index === undefined ? 0 : command.index;
          if (typeof selector !== "string" || !selector.trim()) {
            return fail(`${type} requires a nonempty selector`);
          }
          if (!Number.isSafeInteger(index) || index < 0) {
            return fail(`${type} requires a nonnegative integer index`);
          }
          let target: HTMLElement | null;
          try {
            target = document.querySelectorAll<HTMLElement>(selector)[index] ?? null;
          } catch {
            return fail(`${type} invalid CSS selector`);
          }
          if (!(target instanceof HTMLElement)) {
            return fail(`${type} HTML target not found`, { index });
          }
          if (type === "focus-selector") {
            target.focus();
            return document.activeElement === target
              ? { ok: true, selector, index, focused: true }
              : fail(`${type} focus did not land on target`, { index });
          }
          const focusError =
            type === "press-arrow-selector" &&
            arrowFocusError(command.key, command.requireFocus, target);
          if (focusError) return fail(focusError, { index });
          const key = type === "press-arrow-selector" ? command.key : "Escape";
          const event = new KeyboardEvent("keydown", {
            key,
            code: key,
            bubbles: true,
            cancelable: true,
          });
          target.dispatchEvent(event);
          return {
            ok: true,
            selector,
            index,
            ...(type === "press-escape-selector"
              ? { escapeDispatched: true }
              : { keyDispatched: key }),
            defaultPrevented: event.defaultPrevented,
            isTrusted: event.isTrusted,
          };
        }
        case "click-selector": {
          if (!command.selector) {
            return fail("click-selector requires selector");
          }
          const index = command.index ?? 0;
          const target = selectorTarget(command.selector, index);
          if (!target) {
            return fail("click-selector target not found", { selector: command.selector, index });
          }
          target.click();
          return { ok: true, selector: command.selector, index };
        }
        case "contextmenu-selector": {
          if (!command.selector) {
            return fail("contextmenu-selector requires selector");
          }
          const index = command.index ?? 0;
          const target = selectorTarget(command.selector, index);
          if (!target) {
            return fail("contextmenu-selector target not found", {
              selector: command.selector,
              index,
            });
          }
          target.dispatchEvent(
            new MouseEvent("contextmenu", {
              bubbles: true,
              cancelable: true,
              button: 2,
              buttons: 2,
              clientX: target.getBoundingClientRect().left + 8,
              clientY: target.getBoundingClientRect().top + 8,
            }),
          );
          return { ok: true, selector: command.selector, index };
        }
        case "select-text": {
          if (!command.selector) {
            return fail("select-text requires selector");
          }
          const index = command.index ?? 0;
          const target = selectorTarget(command.selector, index);
          if (!target) {
            return fail("select-text target not found", { selector: command.selector, index });
          }
          const selectedText = selectElementText(target, command.text);
          if (!selectedText) {
            return fail("select-text found no selectable text", {
              selector: command.selector,
              index,
              text: command.text ?? null,
            });
          }
          return { ok: true, selector: command.selector, index, selectedText };
        }
        case "set-input-value": {
          if (!command.selector) {
            return fail("set-input-value requires selector");
          }
          const index = command.index ?? 0;
          const target = selectorTarget(command.selector, index);
          if (!target) {
            return fail("set-input-value target not found", { selector: command.selector, index });
          }
          const value = command.value ?? "";
          if (!setInputValue(target, value)) {
            return fail("set-input-value requires an input, textarea or available select option", {
              selector: command.selector,
              index,
              tagName: target.tagName,
            });
          }
          return { ok: true, selector: command.selector, index, value };
        }
        case "paste-test-image": {
          if (!command.selector) {
            return fail("paste-test-image requires selector");
          }
          const index = command.index ?? 0;
          const target = selectorTarget(command.selector, index);
          if (!target) {
            return fail("paste-test-image target not found", { selector: command.selector, index });
          }
          const paste = dispatchTestImagePaste(
            target,
            command.name,
            command.mimeType,
            command.dataBase64,
            command.clipboardText,
          );
          if (!paste) {
            return fail("paste-test-image target is not a textarea", {
              selector: command.selector,
              index,
              tagName: target.tagName,
            });
          }
          return {
            ok: true,
            selector: command.selector,
            index,
            name: command.name ?? "pivan-smoke.png",
            mimeType: command.mimeType ?? "image/png",
            ...paste,
          };
        }
        case "scroll-selector":
          return scrollSelector(command);
        case "scheduler-smoke":
          return seedSchedulerSmoke(
            store.getState().workspace.summary?.root ?? null,
            command.storageScenario,
          )
            ? { ok: true, fixture: "Fact-only presentation fixtures; no jobs executed" }
            : fail("Scheduler smoke is development-only and requires a known storage scenario");
        case "git-background-smoke":
          return handleGitBackgroundSmoke(command, store, dispatch);
        case "protected-report-smoke":
          return captureProtectedReport(command.expectedInstance);
        case "kanban-velocity-smoke":
          return probeVelocityChart(command);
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
        case "get-window-bounds":
          return { ok: true, bounds: await getWindowBounds() };
        case "set-window-bounds":
          return { ok: true, bounds: await setWindowBounds(command) };
        case "close-window":
          window.setTimeout(() => {
            void getCurrentWindow().close();
          }, 50);
          return { ok: true };
        case "get-memory":
          return { ok: true, memory: await getMemorySnapshot() };
        case "get-dom-stats":
          return {
            ok: true,
            dom: getDomStats(
              getLifecycleStats(
                piRpcSessions,
                registeredCockpitSessionIds,
                harnessSessionActivity,
                cockpitSessionRecords,
                diffRecordIds,
                diffSessionIndex,
              ),
            ),
          };
        case "get-about-info":
          return { ok: true, about: await getAboutInfo() };
        case "get-rendering-status":
          return handleRenderingObservation(command, renderingObservation);
        case "get-bundled-prompt":
          // Full bridge only; fixed-ID native validation, no context or launch effects.
          return {
            ok: true,
            template: await readWorkspacePromptTemplate(command.id as PromptTemplateId),
          };
        case "open-about":
          window.dispatchEvent(new CustomEvent("pivan-dev-bridge-open-about"));
          return { ok: true, opened: "about" };
        case "memory-diagnostic-export": {
          const profilerLimit = command.limit ?? 15;
          const [about, memory] = await Promise.all([getAboutInfo(), getMemorySnapshot()]);
          const dom = getDomStats(
            getLifecycleStats(
              piRpcSessions,
              registeredCockpitSessionIds,
              harnessSessionActivity,
              cockpitSessionRecords,
              diffRecordIds,
              diffSessionIndex,
            ),
          );
          const profiler = getUiResponsivenessProfilerSummary(profilerLimit);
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
                diffRecords: state.diffRecords.byId,
                diffRecordIds: state.diffRecords.order,
              }),
              profiler,
              webview: getWebviewOriginIdentity(window.location),
              generatedVia: "dev-bridge",
              profilerLimit,
            }),
          };
        }
        case "capture-self": {
          const outputPath = command.out ?? command.outputPath;
          if (!outputPath) {
            return fail("capture-self requires out/outputPath");
          }
          const result = await captureSelfScreenshot(outputPath, command.selector);
          return { ok: true, ...result };
        }
        case "ui-profiler-enable":
          setUiResponsivenessProfilerEnabled(true, { reset: command.reset !== false });
          return { ok: true, profiler: getUiResponsivenessProfilerSummary(command.limit) };
        case "ui-profiler-disable":
          setUiResponsivenessProfilerEnabled(false);
          return { ok: true, profiler: getUiResponsivenessProfilerSummary(command.limit) };
        case "ui-profiler-reset":
          resetUiResponsivenessProfiler();
          return { ok: true, profiler: getUiResponsivenessProfilerSummary(command.limit) };
        case "ui-profiler-summary":
          return { ok: true, profiler: getUiResponsivenessProfilerSummary(command.limit) };
        case "open-git-diff": {
          if (!command.path) {
            return fail("open-git-diff requires path");
          }
          dispatch(gitDiffTabOpened({ path: command.path }));
          return { ok: true, path: command.path };
        }
        case "close-active-tab": {
          if (!activeTabId) {
            return { ok: true, closed: 0 };
          }
          dispatch(userTabClosed(activeTabId));
          return { ok: true, closed: 1, tabId: activeTabId };
        }
        case "close-all-diff-tabs": {
          const diffTabIds = openTabs
            .filter((tab) => tab.kind === "git-diff" || tab.kind === "agent-diff")
            .map((tab) => tab.id);
          diffTabIds.forEach((tabId) => dispatch(userTabClosed(tabId)));
          return { ok: true, closed: diffTabIds.length, tabIds: diffTabIds };
        }
        case "assert-selector": {
          if (!command.selector) {
            return fail("assert-selector requires selector");
          }
          const index = command.index ?? 0;
          const target = selectorTarget(command.selector, index);
          if (!target) return fail("selector not found", { selector: command.selector, index });
          const bounds = target.getBoundingClientRect();
          const style = window.getComputedStyle(target);
          return {
            ok: true,
            selector: command.selector,
            index,
            bounds: {
              x: bounds.x,
              y: bounds.y,
              width: bounds.width,
              height: bounds.height,
            },
            clientWidth: target.clientWidth,
            scrollWidth: target.scrollWidth,
            style: Object.fromEntries(
              [
                "padding-top",
                "padding-bottom",
                "padding-left",
                "padding-right",
                "row-gap",
                "column-gap",
                "font-size",
                "line-height",
                "min-height",
              ].map((property) => [property, style.getPropertyValue(property)]),
            ),
          };
        }
        case "assert-text": {
          if (!command.text) {
            return fail("assert-text requires text");
          }
          const found = pageText(command.selector).includes(command.text);
          return found
            ? { ok: true, text: command.text, selector: command.selector ?? null }
            : fail("text not found", { text: command.text, selector: command.selector ?? null });
        }
        case "wait-for-selector": {
          if (!command.selector) {
            return fail("wait-for-selector requires selector");
          }
          const index = command.index ?? 0;
          const found = await waitUntil(
            () => Boolean(selectorTarget(command.selector!, index)),
            command.timeoutMs,
          );
          return found
            ? { ok: true, selector: command.selector, index }
            : fail("selector wait timed out", { selector: command.selector, index });
        }
        case "wait-for-text": {
          if (!command.text) {
            return fail("wait-for-text requires text");
          }
          const found = await waitUntil(
            () => pageText(command.selector).includes(command.text!),
            command.timeoutMs,
          );
          return found
            ? { ok: true, text: command.text, selector: command.selector ?? null }
            : fail("text wait timed out", {
                text: command.text,
                selector: command.selector ?? null,
              });
        }
        default:
          return fail("unknown command", { command });
      }
    };

    commandHandler.current = handleCommand;
  }, [
    activeTabId,
    cockpitSessionRecords,
    cockpitVisible,
    diffRecordIds,
    diffSessionIndex,
    dispatch,
    harnessSessionActivity,
    openTabs,
    piRpcSessions,
    registeredCockpitSessionIds,
    selectedDiffPath,
    store,
  ]);

  useEffect(() => {
    let cancelled = false;
    let unlisten: (() => void) | null = null;
    void onDevBridgeCommand((command) => {
      const handleCommand = commandHandler.current;
      if (cancelled || !handleCommand) return;
      void handleCommand(command)
        .then((result) => {
          if (result === null) return;
          void reportDevBridgeResult(command.requestId, result);
        })
        .catch((error: unknown) => {
          void reportDevBridgeResult(command.requestId, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        });
    }).then((fn) => {
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      renderingObservation.current?.abort();
      unlisten?.();
    };
  }, []);
}
