import { expect, it, vi } from "vitest";
import { renderMermaid } from "../components/mermaidRenderer";

vi.mock("mermaid", () => {
  throw new Error("bundled chunk unavailable");
});

it("rejects failed bundled imports without leaving measurement DOM or a stuck queue", async () => {
  await expect(renderMermaid("flowchart LR\n A-->B")).rejects.toThrow();
  await expect(renderMermaid("flowchart LR\n A-->C")).rejects.toThrow();
  expect(document.querySelector(".mermaid-measurement")).toBeNull();
});
