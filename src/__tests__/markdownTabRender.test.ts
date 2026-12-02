import { describe, expect, it } from "vitest";
import {
  resolveTabMarkdownMode,
  shouldRenderMarkdownEditorPane,
  shouldRenderMarkdownPreviewPane,
} from "../features/editor/domain/tabView";
import type { MarkdownMode, OpenTab } from "../shared/editorTabs";

const tab = (id: string): Pick<OpenTab, "id"> => ({ id });

describe("resolveTabMarkdownMode", () => {
  it("returns the per-tab mode from the modes record", () => {
    const modes: Record<string, MarkdownMode> = { a: "source", b: "preview" };
    expect(resolveTabMarkdownMode(tab("a"), modes)).toBe("source");
    expect(resolveTabMarkdownMode(tab("b"), modes)).toBe("preview");
  });

  it("falls back to the default mode when the tab has no entry", () => {
    expect(resolveTabMarkdownMode(tab("missing"), {})).toBe("preview");
    expect(resolveTabMarkdownMode(tab("missing"), { other: "source" })).toBe("preview");
  });

  it("default mode is 'preview' (matches useTabs.ts default)", () => {
    expect(resolveTabMarkdownMode(tab("any"), {})).toBe("preview");
  });

  it("returns DIFFERENT modes for two tabs with different entries — the property the T0042-v2 bug violated", () => {
    const modes: Record<string, MarkdownMode> = {
      "tab-a": "source",
      "tab-b": "preview",
    };
    expect(resolveTabMarkdownMode(tab("tab-a"), modes)).toBe("source");
    expect(resolveTabMarkdownMode(tab("tab-b"), modes)).toBe("preview");
  });
});

describe("pane render decisions", () => {
  it("editor pane is rendered for source, NOT for preview", () => {
    expect(shouldRenderMarkdownEditorPane("source")).toBe(true);
    expect(shouldRenderMarkdownEditorPane("preview")).toBe(false);
  });

  it("preview pane is rendered for preview, NOT for source", () => {
    expect(shouldRenderMarkdownPreviewPane("preview")).toBe(true);
    expect(shouldRenderMarkdownPreviewPane("source")).toBe(false);
  });

  it("regression-pin: rendering decisions are PURE functions of mode — using a different mode for two tabs MUST produce different render plans", () => {
    const tabAMode: MarkdownMode = "source";
    const tabBMode: MarkdownMode = "preview";

    expect(shouldRenderMarkdownEditorPane(tabAMode)).toBe(true);
    expect(shouldRenderMarkdownPreviewPane(tabAMode)).toBe(false);

    expect(shouldRenderMarkdownEditorPane(tabBMode)).toBe(false);
    expect(shouldRenderMarkdownPreviewPane(tabBMode)).toBe(true);
  });
});
