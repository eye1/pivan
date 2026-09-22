import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownContent } from "../sharedComponents";
import { makeTaskArtifactTab } from "./factories/index";
import { readAppCssWithImports } from "./test-utils";

const { renderMermaid, readAsset } = vi.hoisted(() => ({
  renderMermaid: vi.fn(),
  readAsset: vi.fn().mockResolvedValue("data:image/png;base64,fixture"),
}));
vi.mock("../components/mermaidRenderer", () => ({ renderMermaid }));
vi.mock("../services/workspace", () => ({ readWorkspaceAssetDataUrl: readAsset }));

const fence = (source: string) => `\`\`\`mermaid\n${source}\n\`\`\``;
const openLink = vi.fn();
function preview(content: string) {
  return (
    <MarkdownContent tab={makeTaskArtifactTab()} content={content} onOpenMarkdownLink={openLink} />
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  renderMermaid.mockResolvedValue("data:image/svg+xml,fixture");
});

describe("shared Markdown Mermaid integration", () => {
  it("explicitly hides closed source details for WebView and DOM capture", () => {
    expect(readAppCssWithImports()).toMatch(
      /\.mermaid-preview details:not\(\[open\]\) > pre\s*\{\s*display: none;/,
    );
  });

  it("routes independent fences without nesting figures inside pre and preserves adjacent Markdown", async () => {
    const { container } = render(
      preview(
        [
          fence("flowchart TB\n  A --> B"),
          fence("sequenceDiagram\n  A->>B: Hello"),
          "`mermaid`",
          "```js\nconst a = 1;\n```",
          "[Next](next.md)",
          "![Local](image.png)",
          "| Name | Value |\n| --- | --- |\n| row | cell |",
        ].join("\n\n"),
      ),
    );
    await waitFor(() => expect(screen.getAllByAltText("Rendered Mermaid diagram")).toHaveLength(2));
    expect(renderMermaid.mock.calls.map(([source]) => source)).toEqual([
      "flowchart TB\n  A --> B\n",
      "sequenceDiagram\n  A->>B: Hello\n",
    ]);
    expect(container.querySelector("pre figure")).toBeNull();
    expect(container.querySelector("code.language-js")?.textContent).toBe("const a = 1;\n");
    expect(screen.getByRole("table")).toBeTruthy();
    expect(await screen.findByAltText("Local")).toHaveAttribute(
      "src",
      "data:image/png;base64,fixture",
    );
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(openLink).toHaveBeenCalledWith("next.md");
  });

  it("suppresses stale results, does not rerender unchanged source and recovers from errors", async () => {
    let resolveOld!: (value: string) => void;
    renderMermaid.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveOld = resolve;
      }),
    );
    const { rerender } = render(preview(fence("flowchart TB\n A-->B")));
    expect(screen.getByRole("status")).toBeTruthy();
    renderMermaid.mockRejectedValueOnce(new Error("parse error"));
    rerender(preview(fence("invalid")));
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText("invalid", { selector: "code" })).toBeTruthy();
    expect(screen.getByText("Mermaid source").parentElement).toHaveAttribute("open");
    await act(async () => resolveOld("data:image/svg+xml,stale"));
    expect(screen.queryByAltText("Rendered Mermaid diagram")).toBeNull();
    rerender(preview(fence("flowchart LR\n A-->C")));
    await screen.findByAltText("Rendered Mermaid diagram");
    expect(screen.queryByRole("alert")).toBeNull();
    rerender(preview(fence("flowchart LR\n A-->C") + "\n\nUnrelated text"));
    expect(renderMermaid).toHaveBeenCalledTimes(3);
  });

  it("does not mount a late result after unmount", async () => {
    let resolve!: (value: string) => void;
    renderMermaid.mockReturnValueOnce(
      new Promise<string>((done) => {
        resolve = done;
      }),
    );
    const { unmount, container } = render(preview(fence("flowchart TB\n A-->B")));
    unmount();
    await act(async () => resolve("data:image/svg+xml,late"));
    expect(container).toBeEmptyDOMElement();
  });

  it("shows escaped source when the WebView cannot decode the SVG image", async () => {
    render(preview(fence("flowchart LR\n A-->B")));
    fireEvent.error(await screen.findByAltText("Rendered Mermaid diagram"));
    expect(screen.getByRole("alert")).toHaveTextContent("Unable to display");
    expect(screen.getByText("Mermaid source").parentElement).toHaveAttribute("open");
  });

  it("keeps inline Mermaid and ordinary fences out of the renderer", () => {
    render(preview("`mermaid`\n\n```text\nmermaid\n```"));
    expect(renderMermaid).not.toHaveBeenCalled();
  });
});
