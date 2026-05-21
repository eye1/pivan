/**
 * Shared test utilities — renderWithProviders, store factory, Tauri mocks.
 *
 * These consolidate the most common patterns seen across ~65 test files:
 * - Redux Provider wrapping for component tests
 * - Store creation with all slices
 * - Tauri invoke() mocking
 * - Tauri event listener mocking
 */

import React, { type ReactElement } from "react";
import { Provider } from "react-redux";
import { render, type RenderResult, type RenderOptions } from "@testing-library/react";
import { vi, type Mock } from "vitest";
import type { RootState } from "../../store/store";
import { createTestStore } from "./factories";

// Re-export factory functions for convenience
export { createTestStore };
export {
  makeTaskSummary,
  makeProjectFileTab,
  makeTaskArtifactTab,
  makeLiveCockpitTab,
  makeGitDiffTab,
  makeAgentDiffTab,
} from "./factories";
export { makeCockpitTurn, makeTurnFile, makeEditRecord, makeTurnWithFiles } from "./factories";
export { makeHarnessGuiEvent } from "./factories";
export { makeWorkspaceSummary } from "./factories";

// ---------------------------------------------------------------------------
// renderWithProviders
// ---------------------------------------------------------------------------

interface RenderWithProvidersOptions extends Omit<RenderOptions, "wrapper"> {
  preloadedState?: Partial<RootState>;
  store?: ReturnType<typeof createTestStore>;
}

/**
 * Render a React component wrapped in a Redux Provider with a test store.
 *
 * Usage:
 *   const { store, ...renderResult } = renderWithProviders(<MyComponent />);
 *   // Or with preloaded state:
 *   renderWithProviders(<MyComponent />, { preloadedState: { ... } });
 */
export function renderWithProviders(
  ui: ReactElement,
  options: RenderWithProvidersOptions = {},
): RenderResult & { store: ReturnType<typeof createTestStore> } {
  const { preloadedState, store = createTestStore(preloadedState), ...renderOptions } = options;

  function Wrapper({ children }: { children: React.ReactNode }) {
    return <Provider store={store}>{children}</Provider>;
  }

  return {
    store,
    ...render(ui, { wrapper: Wrapper, ...renderOptions }),
  };
}

// ---------------------------------------------------------------------------
// mockTauriInvoke — typed vi.fn() for invoke()
// ---------------------------------------------------------------------------

/**
 * Creates a typed mock for Tauri's invoke() function.
 *
 * The mock is automatically hoisted via vi.mock() for @tauri-apps/api/core.
 * Call mockTauriInvoke() in your test file's top-level code, then use
 * `mockInvoke.mockResolvedValue(...)` in individual tests.
 *
 * Usage:
 *   const mockInvoke = mockTauriInvoke();
 *   mockInvoke.mockResolvedValue({ result: "ok" });
 */
export function mockTauriInvoke(): Mock {
  const mockInvoke = vi.fn(() => Promise.resolve());

  vi.mock("@tauri-apps/api/core", () => ({
    invoke: (...args: unknown[]) => mockInvoke(...args),
  }));

  return mockInvoke;
}

// ---------------------------------------------------------------------------
// mockTauriEvent — Tauri event subscription helper
// ---------------------------------------------------------------------------

type EventCallback<T> = (payload: T) => void;
type UnlistenFn = () => void;
type ListenFn = <T>(event: string, callback: EventCallback<T>) => Promise<UnlistenFn>;

/**
 * Creates a mock for @tauri-apps/api/event listen/emit functions.
 *
 * Returns controlled listen/emit functions so component tests can simulate
 * Tauri events arriving from the backend.
 *
 * Usage:
 *   const { mockEmit, mockListen } = mockTauriEvent();
 *   // In your test, trigger an event:
 *   mockEmit("harness-activity", { type: "agent-busy", ... });
 */
export function mockTauriEvent() {
  const listeners = new Map<string, Set<EventCallback<unknown>>>();

  const mockListen: ListenFn = vi.fn(<T,>(event: string, callback: EventCallback<T>) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(callback as EventCallback<unknown>);
    return Promise.resolve(() => {
      listeners.get(event)?.delete(callback as EventCallback<unknown>);
    });
  });

  const mockEmit = vi.fn(<T,>(event: string, payload: T) => {
    listeners.get(event)?.forEach((cb) => cb(payload));
    return Promise.resolve();
  });

  vi.mock("@tauri-apps/api/event", () => ({
    listen: mockListen,
    emit: mockEmit,
  }));

  return { mockEmit, mockListen };
}
