import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useMarkdownModes } from "../hooks/useMarkdownModes";
import { makeProjectFileTab } from "./factories";
import type { OpenTab } from "../types";

// ---------------------------------------------------------------------------
// useMarkdownModes
// ---------------------------------------------------------------------------

describe("useMarkdownModes", () => {
  it("defaults to 'split' when no active tab", () => {
    const { result } = renderHook(() =>
      useMarkdownModes({ activeTabId: null, activeTab: null }),
    );
    expect(result.current.markdownMode).toBe("split");
  });

  it("defaults to 'preview' for read-only tabs", () => {
    const tab = makeProjectFileTab({ isReadOnly: true }) as OpenTab;
    const { result } = renderHook(() =>
      useMarkdownModes({ activeTabId: tab.id, activeTab: tab }),
    );
    expect(result.current.markdownMode).toBe("preview");
  });

  it("defaults to 'preview' for live-cockpit tabs", () => {
    const tab = { ...makeProjectFileTab(), kind: "live-cockpit" as const, isReadOnly: true } as OpenTab;
    const { result } = renderHook(() =>
      useMarkdownModes({ activeTabId: tab.id, activeTab: tab }),
    );
    expect(result.current.markdownMode).toBe("preview");
  });

  it("returns per-tab mode when set", () => {
    const tab = makeProjectFileTab({ id: "tab-1" }) as OpenTab;
    const { result } = renderHook(() =>
      useMarkdownModes({ activeTabId: tab.id, activeTab: tab }),
    );
    act(() => result.current.setMarkdownMode("source"));
    expect(result.current.markdownMode).toBe("source");
  });

  it("does not set mode for read-only tabs", () => {
    const tab = makeProjectFileTab({ isReadOnly: true, id: "tab-ro" }) as OpenTab;
    const { result } = renderHook(() =>
      useMarkdownModes({ activeTabId: tab.id, activeTab: tab }),
    );
    act(() => result.current.setMarkdownMode("source"));
    expect(result.current.markdownMode).toBe("preview"); // unchanged
  });

  it("tracks different modes for different tabs", () => {
    const tab1 = makeProjectFileTab({ id: "tab-1" }) as OpenTab;
    const tab2 = makeProjectFileTab({ id: "tab-2" }) as OpenTab;

    const { result, rerender } = renderHook(
      ({ activeTabId, activeTab }) => useMarkdownModes({ activeTabId, activeTab }),
      { initialProps: { activeTabId: tab1.id, activeTab: tab1 } },
    );
    act(() => result.current.setMarkdownMode("source"));

    // Switch to tab2
    rerender({ activeTabId: tab2.id, activeTab: tab2 });
    expect(result.current.markdownMode).toBe("preview"); // tab2 default

    act(() => result.current.setMarkdownMode("split"));
    expect(result.current.markdownMode).toBe("split");

    // Switch back to tab1 — should remember "source"
    rerender({ activeTabId: tab1.id, activeTab: tab1 });
    expect(result.current.markdownMode).toBe("source");
  });
});
