import React, { type ReactElement } from "react";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Provider } from "react-redux";
import {
  act,
  render,
  renderHook,
  type RenderResult,
  type RenderOptions,
  type RenderHookOptions,
  type RenderHookResult,
} from "@testing-library/react";
import { vi } from "vitest";
import type { EnhancedStore } from "@reduxjs/toolkit";
import type { RootState } from "../store/store";
import { createTestStore } from "./factories/index";

export { createTestStore };
export {
  makeTaskSummary,
  makeProjectFileTab,
  makeTaskArtifactTab,
  makeLiveCockpitTab,
  makeGitDiffTab,
} from "./factories/index";
export { makeWorkspaceSummary, makeEpicSummary } from "./factories/index";
export { makeKanbanMetadata, makeKanbanGuardrail } from "./factories/index";
export {
  makeCiMonitorRecord,
  makeCiMonitorSnapshot,
  makeWorkspaceCiMonitorRecord,
} from "./factories/index";

export function readCssWithImports(path: string, seen = new Set<string>()): string {
  const resolvedPath = resolve(path);
  if (seen.has(resolvedPath)) return "";
  seen.add(resolvedPath);

  const css = readFileSync(resolvedPath, "utf-8");
  const importRegex = /@import\s+["'](.+?)["'];/g;
  const importedCss: string[] = [];
  let match;
  while ((match = importRegex.exec(css)) !== null) {
    importedCss.push(readCssWithImports(resolve(dirname(resolvedPath), match[1]), seen));
  }

  return [css, ...importedCss].join("\n");
}

export function readAppCssWithImports(): string {
  return readCssWithImports(resolve(__dirname, "../App.css"));
}

export function withStyles(
  file: string,
  markup: string,
  check: (fixture: HTMLElement) => void,
): void {
  withStylesheet(readCssWithImports(resolve(__dirname, "../styles", file)), markup, check);
}

export function withStylesheet(
  css: string,
  markup: string,
  check: (fixture: HTMLElement, sheet: CSSStyleSheet) => void,
): void {
  const style = document.createElement("style");
  style.textContent = css;
  const fixture = document.createElement("div");
  fixture.innerHTML = markup;
  document.head.append(style);
  document.body.append(fixture);
  try {
    if (!style.sheet) throw new Error("Fixture stylesheet did not parse");
    check(fixture, style.sheet);
  } finally {
    fixture.remove();
    style.remove();
  }
}

export function openIndicatorDetails(trigger: Element) {
  if (trigger instanceof HTMLButtonElement && trigger.matches(".memory-indicator")) {
    if (trigger.getAttribute("aria-expanded") !== "true") act(() => trigger.click());
    return;
  }
  if (!(trigger instanceof HTMLElement) || !trigger.closest(".status-copyable-details"))
    throw new Error("Expected a status widget focus target");
  act(() => {
    if (
      document.activeElement === trigger &&
      trigger
        .closest(".status-copyable-details")
        ?.firstElementChild?.getAttribute("aria-expanded") !== "true"
    )
      trigger.blur();
    trigger.focus();
  });
}

export function installScrollIntoViewMock(
  target: Pick<Element, "scrollIntoView"> = HTMLElement.prototype,
) {
  const scrollIntoView = vi.fn();
  Object.defineProperty(target, "scrollIntoView", {
    value: scrollIntoView,
    configurable: true,
  });
  return scrollIntoView;
}

export async function flushAnimationFrames(count = 2) {
  for (let i = 0; i < count; i++) {
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
}

export function installClipboardMock() {
  const writeText = vi.fn(() => Promise.resolve());
  const clipboard: Pick<Clipboard, "writeText"> = { writeText };

  Object.defineProperty(navigator, "clipboard", {
    value: clipboard,
    configurable: true,
  });

  return { clipboard, writeText };
}

export function installResizeObserverMock() {
  const callbacks: ResizeObserverCallback[] = [];

  class MockResizeObserver implements ResizeObserver {
    readonly callback: ResizeObserverCallback;

    constructor(callback: ResizeObserverCallback) {
      this.callback = callback;
      callbacks.push(callback);
    }

    observe = vi.fn();
    unobserve = vi.fn();
    disconnect = vi.fn();
  }

  vi.stubGlobal("ResizeObserver", MockResizeObserver);

  async function triggerResize() {
    await act(async () => {
      for (const callback of callbacks) {
        callback([], {} as ResizeObserver);
      }
      await flushAnimationFrames();
    });
  }

  return { callbacks, MockResizeObserver, triggerResize };
}

interface ProviderTestOptions {
  preloadedState?: Partial<RootState>;
  store?: EnhancedStore;
}

interface RenderWithProvidersOptions extends Omit<RenderOptions, "wrapper">, ProviderTestOptions {}

type RenderHookWithProvidersOptions<Props> = Omit<RenderHookOptions<Props>, "wrapper"> &
  ProviderTestOptions;

function makeProviderWrapper(store: EnhancedStore) {
  return function Wrapper({ children }: { children: React.ReactNode }) {
    return (
      <Provider stabilityCheck="always" store={store}>
        {children}
      </Provider>
    );
  };
}

export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderResult & { store: EnhancedStore } {
  const { preloadedState, store = createTestStore(preloadedState), ...renderOptions } = options;

  const renderResult = render(ui, { wrapper: makeProviderWrapper(store), ...renderOptions });
  return { store, ...renderResult };
}

export function renderHookWithProviders<Result, Props = unknown>(
  callback: (initialProps: Props) => Result,
  options: RenderHookWithProvidersOptions<Props> = {},
): RenderHookResult<Result, Props> & { store: EnhancedStore } {
  const { preloadedState, store = createTestStore(preloadedState), ...renderOptions } = options;
  const hookResult = renderHook(callback, {
    wrapper: makeProviderWrapper(store),
    ...renderOptions,
  });
  return { store, ...hookResult };
}

export function mockTauriInvoke() {
  const mockInvoke = vi.fn(() => Promise.resolve());

  vi.doMock("@tauri-apps/api/core", () => ({
    invoke: mockInvoke,
  }));

  return { mockInvoke };
}

type EventCallback<T> = (payload: T) => void;
type UnlistenFn = () => void;

export function mockTauriEvent() {
  const listeners = new Map<string, Set<EventCallback<unknown>>>();

  const mockListen = vi.fn(
    (_event: string, _callback: EventCallback<unknown>): Promise<UnlistenFn> =>
      Promise.resolve(() => {}),
  );
  const mockEmit = vi.fn((_event: string, _payload: unknown) => Promise.resolve());

  mockListen.mockImplementation((event: string, callback: EventCallback<unknown>) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(callback);
    return Promise.resolve(() => {
      listeners.get(event)?.delete(callback);
    });
  });

  mockEmit.mockImplementation((event: string, payload: unknown) => {
    listeners.get(event)?.forEach((cb) => cb(payload));
    return Promise.resolve();
  });

  vi.doMock("@tauri-apps/api/event", () => ({
    listen: mockListen,
    emit: mockEmit,
  }));

  return { mockEmit, mockListen };
}
