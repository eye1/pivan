import { describe, expect, it } from "vitest";
import {
  DEFAULT_MARKDOWN_MODE,
  isMarkdownSplitMode,
  resolveTabMarkdownMode,
  shouldRenderMarkdownEditorPane,
  shouldRenderMarkdownPreviewPane,
} from "../lib/markdownTabRender";
import type { MarkdownMode, OpenTab } from "../types";

const tab = (id: string): Pick<OpenTab, "id"> => ({ id });

// ---------------------------------------------------------------------------
// resolveTabMarkdownMode
// ---------------------------------------------------------------------------

describe("resolveTabMarkdownMode", () => {
  it("returns the per-tab mode from the modes record", () => {
    const modes: Record<string, MarkdownMode> = { "a": "split", "b": "source" };
    expect(resolveTabMarkdownMode(tab("a"), modes)).toBe("split");
    expect(resolveTabMarkdownMode(tab("b"), modes)).toBe("source");
  });

  it("falls back to the default mode when the tab has no entry", () => {
    expect(resolveTabMarkdownMode(tab("missing"), {})).toBe(DEFAULT_MARKDOWN_MODE);
    expect(resolveTabMarkdownMode(tab("missing"), { "other": "split" })).toBe(DEFAULT_MARKDOWN_MODE);
  });

  it("default mode is 'preview' (matches useTabs.ts default)", () => {
    expect(DEFAULT_MARKDOWN_MODE).toBe("preview");
  });

  it("returns DIFFERENT modes for two tabs with different entries — the property the T042-v2 bug violated", () => {
    // Regression-pin: the bug was using the active tab's mode for every tab in the render loop.
    // With this helper, each tab gets its own mode independent of the active tab.
    const modes: Record<string, MarkdownMode> = {
      "tab-a": "split",
      "tab-b": "preview",
    };
    expect(resolveTabMarkdownMode(tab("tab-a"), modes)).toBe("split");
    expect(resolveTabMarkdownMode(tab("tab-b"), modes)).toBe("preview");
  });
});

// ---------------------------------------------------------------------------
// shouldRenderMarkdownEditorPane / shouldRenderMarkdownPreviewPane
// ---------------------------------------------------------------------------

describe("pane render decisions", () => {
  it("editor pane is rendered for source and split, NOT for preview", () => {
    expect(shouldRenderMarkdownEditorPane("source")).toBe(true);
    expect(shouldRenderMarkdownEditorPane("split")).toBe(true);
    expect(shouldRenderMarkdownEditorPane("preview")).toBe(false);
  });

  it("preview pane is rendered for preview and split, NOT for source", () => {
    expect(shouldRenderMarkdownPreviewPane("preview")).toBe(true);
    expect(shouldRenderMarkdownPreviewPane("split")).toBe(true);
    expect(shouldRenderMarkdownPreviewPane("source")).toBe(false);
  });

  it("split mode triggers the split layout class", () => {
    expect(isMarkdownSplitMode("split")).toBe(true);
    expect(isMarkdownSplitMode("source")).toBe(false);
    expect(isMarkdownSplitMode("preview")).toBe(false);
  });

  it("regression-pin: rendering decisions are PURE functions of mode — using a different mode for two tabs MUST produce different render plans", () => {
    // This is the property the T042-v2 bug violated: with a shared markdownMode
    // value, every markdown tab would unmount its Editor when switching to a
    // tab in preview mode, because the GLOBAL flag flipped.
    //
    // With these helpers + per-tab resolveTabMarkdownMode, each tab's pane
    // render plan is independent of every other tab.
    const tabAMode: MarkdownMode = "split";
    const tabBMode: MarkdownMode = "preview";

    // Tab A in split mode: both panes render, with split class.
    expect(shouldRenderMarkdownEditorPane(tabAMode)).toBe(true);
    expect(shouldRenderMarkdownPreviewPane(tabAMode)).toBe(true);
    expect(isMarkdownSplitMode(tabAMode)).toBe(true);

    // Tab B in preview mode: only preview renders, no split class.
    expect(shouldRenderMarkdownEditorPane(tabBMode)).toBe(false);
    expect(shouldRenderMarkdownPreviewPane(tabBMode)).toBe(true);
    expect(isMarkdownSplitMode(tabBMode)).toBe(false);
  });
});
