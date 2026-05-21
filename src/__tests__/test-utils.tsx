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
import { vi } from "vitest";
import type { RootState } from "../store/store";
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

  const renderResult = render(ui, { wrapper: Wrapper, ...renderOptions });
  return { store, ...renderResult };
}

// ---------------------------------------------------------------------------
// mockTauriInvoke — typed vi.fn() for invoke()
// ---------------------------------------------------------------------------

/**
 * Creates a typed mock for Tauri's invoke() function.
 *
 * Uses vi.hoisted() so the mock is available in the hoisted vi.mock() block.
 * Call at module top-level in your test file.
 *
 * Usage:
 *   const { mockInvoke } = mockTauriInvoke();
 *   mockInvoke.mockResolvedValue({ result: "ok" });
 */
export function mockTauriInvoke() {
  const { mockInvoke } = vi.hoisted(() => ({
    mockInvoke: vi.fn(() => Promise.resolve()),
  }));

  vi.mock("@tauri-apps/api/core", () => ({
    invoke: mockInvoke,
  }));

  return { mockInvoke };
}

// ---------------------------------------------------------------------------
// mockTauriEvent — Tauri event subscription helper
// ---------------------------------------------------------------------------

type EventCallback<T> = (payload: T) => void;
type UnlistenFn = () => void;

/**
 * Creates a mock for @tauri-apps/api/event listen/emit functions.
 *
 * Uses vi.hoisted() so the mock is available in the hoisted vi.mock() block.
 * Call at module top-level in your test file.
 *
 * Usage:
 *   const { mockEmit } = mockTauriEvent();
 *   // In your test, trigger an event:
 *   mockEmit("harness-activity", { type: "agent-busy", ... });
 */
export function mockTauriEvent() {
  const listeners = new Map<string, Set<EventCallback<unknown>>>();

  const { mockListen, mockEmit } = vi.hoisted(() => ({
    mockListen: vi.fn(
      (_event: string, _callback: EventCallback<unknown>): Promise<UnlistenFn> =>
        Promise.resolve(() => {}),
    ),
    mockEmit: vi.fn((_event: string, _payload: unknown) => Promise.resolve()),
  }));

  // Override the hoisted stub with the real implementation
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

  vi.mock("@tauri-apps/api/event", () => ({
    listen: mockListen,
    emit: mockEmit,
  }));

  return { mockEmit, mockListen };
}
