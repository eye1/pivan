import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { renderMermaid } from "../shared/ui/mermaidRenderer";

// jsdom has no SVG layout. Exercise real Mermaid parsing/security/serialization
// here; actual label geometry and WebKit image loading are verified in app smoke.
beforeAll(() => {
  vi.spyOn(SVGElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    width: 100,
    height: 20,
    top: 0,
    left: 0,
    bottom: 20,
    right: 100,
    toJSON: () => ({}),
  });
  Object.defineProperty(SVGElement.prototype, "getBBox", {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 100, height: 20 }),
  });
  Object.defineProperty(SVGElement.prototype, "getComputedTextLength", {
    configurable: true,
    value: () => 100,
  });
});
afterAll(() => {
  vi.restoreAllMocks();
});

function decode(result: string) {
  return decodeURIComponent(result.split(",")[1]);
}

describe("real bundled Mermaid", () => {
  it("renders the overview graph and keeps the product overview copy identical", async () => {
    const doc = readFileSync("docs/components-overview.md", "utf8");
    const source = doc.split("```mermaid\n")[1].split("```")[0];
    const copy = readFileSync("docs/product-overview.md", "utf8");
    expect(copy.split("```mermaid\n")[1].split("```")[0]).toBe(source);
    const svg = decode(await renderMermaid(source));
    const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
    const labels = Array.from(parsed.querySelectorAll("text"), (node) => node.textContent).join(
      "\n",
    );
    expect(labels).toContain("Pivan app");
    expect(labels).toContain("pivan-harness CLI");
    expect(labels).toContain("External integrations");
    expect(svg).not.toMatch(/foreignObject|<script|<a\s/);
    expect(document.querySelector(".mermaid-measurement")).toBeNull();
  });

  it("renders sequence diagrams and independent repeated node IDs", async () => {
    const results = await Promise.all([
      renderMermaid("sequenceDiagram\n Alice->>Bob: Hello\n Bob-->>Alice: Ready"),
      renderMermaid("flowchart LR\n A-->B"),
      renderMermaid("flowchart LR\n A-->B"),
    ]);
    expect(decode(results[0])).toContain("Hello");
    expect(results[1]).not.toBe(results[2]);
  });

  it("contains malformed input and recovers on a subsequent valid render", async () => {
    await expect(renderMermaid("flowchart TB\n A[unclosed")).rejects.toBeDefined();
    expect(document.querySelector(".mermaid-measurement")).toBeNull();
    expect(decode(await renderMermaid("flowchart LR\n A-->B"))).toContain("<svg");
  });
});
