/**
 * Shared Tauri IPC mock module.
 *
 * Provides controllable mocks for:
 *  - `@tauri-apps/api/core.invoke()`          → `mockInvoke()`
 *  - `@tauri-apps/api/event.listen()`          → `mockListen()`
 *  - `@tauri-apps/plugin-opener.openUrl()`     → `mockOpenUrl()`
 *  - `@tauri-apps/plugin-opener.revealItemInDir()` → `mockRevealItemInDir()`
 *
 * Usage in a test file:
 *   import { mockInvoke, mockListen, mockOpenUrl, resetTauriMocks } from "../__mocks__/tauri";
 *   vi.mock("@tauri-apps/api/core", () => ({ invoke: mockInvoke }));
 *   vi.mock("@tauri-apps/api/event", () => ({ listen: mockListen }));
 *   vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: mockOpenUrl, revealItemInDir: mockRevealItemInDir }));
 *
 * By default mocks are no-ops. Call `initMockInvoke(handler)`,
 * `initMockListen(handler)`, or `initMockRevealItemInDir(handler)`
 * in beforeEach to set test-specific behaviour.
 */

import { vi } from "vitest";

// ---------------------------------------------------------------------------
// Tauri invoke
// ---------------------------------------------------------------------------

type InvokeFn = (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;

let invokeHandler: InvokeFn | null = null;

export const mockInvoke = vi.fn((cmd: string, args?: Record<string, unknown>) => {
  if (invokeHandler) return invokeHandler(cmd, args);
  throw new Error(`mockInvoke called for "${cmd}" with no handler installed`);
});

export function initMockInvoke(handler: InvokeFn) {
  invokeHandler = handler;
}

// ---------------------------------------------------------------------------
// Tauri event listen
// ---------------------------------------------------------------------------

type ListenHandler = (
  event: string,
  handler: (event: { payload: unknown }) => void,
) => Promise<() => void>;

let listenHandler: ListenHandler | null = null;

export const mockListen = vi.fn((event: string, handler: (event: { payload: unknown }) => void) => {
  if (listenHandler) return listenHandler(event, handler);
  // Default: return a no-op unlisten
  return Promise.resolve(() => {});
});

export function initMockListen(handler: ListenHandler) {
  listenHandler = handler;
}

/**
 * Convenience: store registered listeners so tests can simulate event emission.
 * Call `mockListenCollector()` and emit events via the returned emitter.
 */
export function mockListenCollector(): {
  emit: (event: string, payload: unknown) => void;
  reset: () => void;
} {
  const listeners = new Map<string, Array<(e: { payload: unknown }) => void>>();

  initMockListen((event, handler) => {
    const existing = listeners.get(event) ?? [];
    existing.push(handler);
    listeners.set(event, existing);
    return Promise.resolve(() => {
      const arr = listeners.get(event) ?? [];
      const idx = arr.indexOf(handler);
      if (idx >= 0) arr.splice(idx, 1);
    });
  });

  return {
    emit(event, payload) {
      listeners.get(event)?.forEach((h) => h({ payload }));
    },
    reset() {
      listeners.clear();
    },
  };
}

// ---------------------------------------------------------------------------
// Tauri plugin-opener
// ---------------------------------------------------------------------------

type OpenUrlFn = (url: string) => Promise<void>;

let openUrlHandler: OpenUrlFn | null = null;

export const mockOpenUrl = vi.fn((url: string) => {
  if (openUrlHandler) return openUrlHandler(url);
  return Promise.resolve();
});

export function initMockOpenUrl(handler: OpenUrlFn) {
  openUrlHandler = handler;
}

// ---------------------------------------------------------------------------
// Tauri plugin-opener revealItemInDir
// ---------------------------------------------------------------------------

type RevealItemFn = (path: string | string[]) => Promise<void>;

let revealItemHandler: RevealItemFn | null = null;

export const mockRevealItemInDir = vi.fn((path: string | string[]) => {
  if (revealItemHandler) return revealItemHandler(path);
  return Promise.resolve();
});

export function initMockRevealItemInDir(handler: RevealItemFn) {
  revealItemHandler = handler;
}

// ---------------------------------------------------------------------------
// Reset all mocks
// ---------------------------------------------------------------------------

export function resetTauriMocks() {
  invokeHandler = null;
  listenHandler = null;
  openUrlHandler = null;
  revealItemHandler = null;
  mockInvoke.mockClear();
  mockListen.mockClear();
  mockOpenUrl.mockClear();
  mockRevealItemInDir.mockClear();
}
