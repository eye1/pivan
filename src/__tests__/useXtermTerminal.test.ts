import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

// ---------------------------------------------------------------------------
// Mocks for xterm.js — must be hoisted so vi.mock can reference them
// ---------------------------------------------------------------------------

const {
  mockTerminalOnData,
  mockTerminalWrite,
  mockTerminalOpen,
  mockTerminalDispose,
  mockTerminalFocus,
  mockTerminalRefresh,
  mockTerminalLoadAddon,
  mockTerminalAttachCustomKeyEventHandler,
  mockFitAddonFit,
  xtermElement,
} = vi.hoisted(() => {
  const el = document.createElement("div");
  return {
    mockTerminalOnData: vi.fn(),
    mockTerminalWrite: vi.fn(),
    mockTerminalOpen: vi.fn(),
    mockTerminalDispose: vi.fn(),
    mockTerminalFocus: vi.fn(),
    mockTerminalRefresh: vi.fn(),
    mockTerminalLoadAddon: vi.fn(),
    mockTerminalAttachCustomKeyEventHandler: vi.fn(),
    mockFitAddonFit: vi.fn(),
    xtermElement: el,
  };
});

vi.mock("@xterm/xterm", () => ({
  Terminal: class MockTerminal {
    element = xtermElement;
    cols = 80;
    rows = 24;
    write = mockTerminalWrite;
    open = mockTerminalOpen;
    dispose = mockTerminalDispose;
    focus = mockTerminalFocus;
    refresh = mockTerminalRefresh;
    loadAddon = mockTerminalLoadAddon;
    attachCustomKeyEventHandler = mockTerminalAttachCustomKeyEventHandler;
    onData(cb: (data: string) => void) {
      mockTerminalOnData.mockImplementation(cb);
    }
  },
}));

vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class MockFitAddon {
    fit = mockFitAddonFit;
    activate = vi.fn();
    dispose = vi.fn();
  },
}));

vi.mock("@xterm/addon-web-links", () => ({
  WebLinksAddon: class MockWebLinksAddon {
    constructor(_handler?: unknown) {}
    activate = vi.fn();
    dispose = vi.fn();
  },
}));

// ---------------------------------------------------------------------------
// JSDOM polyfills
// ---------------------------------------------------------------------------

// ResizeObserver is not available in jsdom
(globalThis as Record<string, unknown>).ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

// requestAnimationFrame is needed for the fit settlement chain
(globalThis as Record<string, unknown>).requestAnimationFrame =
  (globalThis as Record<string, unknown>).requestAnimationFrame ??
  ((cb: FrameRequestCallback) => setTimeout(cb, 0) as unknown as number);

// ---------------------------------------------------------------------------
// Mocks for Tauri services
// ---------------------------------------------------------------------------

const { mockResizeTerminalSession, mockTerminalWriteService } = vi.hoisted(() => ({
  mockResizeTerminalSession: vi.fn(),
  mockTerminalWriteService: vi.fn(),
}));

vi.mock("../services/terminal", () => ({
  resizeTerminalSession: (...args: unknown[]) => mockResizeTerminalSession(...args),
  terminalWrite: (...args: unknown[]) => mockTerminalWriteService(...args),
}));

vi.mock("../lib/terminalKeyEncoding", () => ({
  encodeModifiedEnterSequence: vi.fn(() => null),
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

import { useXtermTerminal } from "../hooks/useXtermTerminal";

function renderHook_() {
  return renderHook(() => useXtermTerminal());
}

function createContainer(): HTMLDivElement {
  const container = document.createElement("div");
  // Set dimensions so fit() produces reasonable cols/rows (> 1)
  Object.defineProperty(container, "clientWidth", { value: 800, configurable: true });
  Object.defineProperty(container, "clientHeight", { value: 400, configurable: true });
  return container;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
});

describe("useXtermTerminal — openTerminal", () => {
  it("creates a terminal on the given container", async () => {
    const { result } = renderHook_();
    const container = createContainer();

    await act(async () => {
      result.current.openTerminal(1, container);
    });

    expect(mockTerminalOpen).toHaveBeenCalledWith(container);
    expect(mockTerminalLoadAddon).toHaveBeenCalledTimes(2); // FitAddon + WebLinksAddon
  });

  it("no-ops if terminal already exists for session", async () => {
    const { result } = renderHook_();
    const container = createContainer();

    await act(async () => {
      result.current.openTerminal(1, container);
    });
    const openCount = mockTerminalOpen.mock.calls.length;

    // Second open for same session should be a no-op
    await act(async () => {
      result.current.openTerminal(1, container);
    });

    expect(mockTerminalOpen).toHaveBeenCalledTimes(openCount);
  });

  it("creates independent terminals for different sessions", async () => {
    const { result } = renderHook_();
    const c1 = createContainer();
    const c2 = createContainer();

    await act(async () => {
      result.current.openTerminal(1, c1);
      result.current.openTerminal(2, c2);
    });

    expect(mockTerminalOpen).toHaveBeenCalledTimes(2);
    expect(mockTerminalOpen).toHaveBeenCalledWith(c1);
    expect(mockTerminalOpen).toHaveBeenCalledWith(c2);
  });
});

describe("useXtermTerminal — closeTerminal", () => {
  it("disposes terminal and cleans up observers", async () => {
    const { result } = renderHook_();
    const container = createContainer();

    await act(async () => {
      result.current.openTerminal(1, container);
    });

    await act(async () => {
      result.current.closeTerminal(1);
    });

    expect(mockTerminalDispose).toHaveBeenCalled();
  });

  it("no-ops if terminal does not exist", () => {
    const { result } = renderHook_();

    act(() => {
      result.current.closeTerminal(99);
    });

    expect(mockTerminalDispose).not.toHaveBeenCalled();
  });
});

describe("useXtermTerminal — writeOutput", () => {
  it("writes data to the correct terminal session", async () => {
    const { result } = renderHook_();
    const container = createContainer();

    await act(async () => {
      result.current.openTerminal(1, container);
    });

    await act(async () => {
      result.current.writeOutput(1, "hello");
    });

    expect(mockTerminalWrite).toHaveBeenCalledWith("hello");
  });

  it("no-ops if session does not exist", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.writeOutput(99, "data");
    });

    expect(mockTerminalWrite).not.toHaveBeenCalled();
  });
});

describe("useXtermTerminal — focusTerminal", () => {
  it("focuses the terminal for the given session", async () => {
    const { result } = renderHook_();
    const container = createContainer();

    await act(async () => {
      result.current.openTerminal(1, container);
    });

    await act(async () => {
      result.current.focusTerminal(1);
    });

    expect(mockTerminalFocus).toHaveBeenCalled();
  });

  it("no-ops if session does not exist", () => {
    const { result } = renderHook_();
    act(() => result.current.focusTerminal(99));
    expect(mockTerminalFocus).not.toHaveBeenCalled();
  });
});

describe("useXtermTerminal — refitTerminal", () => {
  it("no-ops gracefully when terminal exists but DOM is not attached", async () => {
    const { result } = renderHook_();
    const container = createContainer();

    await act(async () => {
      result.current.openTerminal(1, container);
    });

    // fitSession returns early because the mock xterm element has no
    // parentElement — this is a DOM limitation of the test environment.
    // The important thing: refitTerminal does not throw.
    await act(async () => {
      result.current.refitTerminal(1);
    });

    // Verify refitTerminal doesn't throw for a non-existent session either
    act(() => {
      result.current.refitTerminal(99);
    });
  });
});

describe("useXtermTerminal — disposeAll", () => {
  it("disposes all open terminals", async () => {
    const { result } = renderHook_();

    await act(async () => {
      result.current.openTerminal(1, createContainer());
      result.current.openTerminal(2, createContainer());
    });

    await act(async () => {
      result.current.disposeAll();
    });

    expect(mockTerminalDispose).toHaveBeenCalledTimes(2);
  });
});
