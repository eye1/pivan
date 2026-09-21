import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderMermaid } from "../components/mermaidRenderer";

const { initialize, render } = vi.hoisted(() => ({ initialize: vi.fn(), render: vi.fn() }));
vi.mock("mermaid", () => ({ default: { initialize, render } }));
const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>safe</text></svg>';

beforeEach(() => {
  vi.clearAllMocks();
  render.mockResolvedValue({ svg });
});

describe("Mermaid security and vendor lifecycle", () => {
  it.each([
    "",
    "pie\n title Unsupported",
    "a".repeat(20_001),
    "\n".repeat(401),
    '%%{init: {"securityLevel":"loose"}}%%\nflowchart TB\n A-->B',
    "---\nconfig:\n securityLevel: loose\n---\nflowchart TB\n A-->B",
    'flowchart TB\n A["<img src=x onerror=alert(1)>"]',
    'flowchart TB\n A["&lt;script&gt;"]',
    'flowchart TB\n A["#60;img#62;"]',
    'flowchart TB\n A-->B\n click A "https://evil.test"',
    "flowchart TB\n A-->B;click A callback",
    "flowchart TB\n A-->B\n classDef default fill:red",
    'flowchart TB\n A@{img: "https://evil.test/x"}',
    'flowchart TB\n A["[link](https://evil.test)"]',
    "sequenceDiagram\n link A: Site@https://evil.test",
    "flowchart TB\n A-->B\n style A fill:url(//evil.test)",
  ])("rejects unsafe/unsupported/oversized input before library rendering: %s", async (source) => {
    await expect(renderMermaid(source)).rejects.toThrow();
    expect(render).not.toHaveBeenCalled();
    expect(document.querySelector(".mermaid-measurement")).toBeNull();
  });

  it("pins strict configuration and sanitizes output into a noninteractive image", async () => {
    render.mockResolvedValueOnce({
      svg: '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><div>HTML</div></foreignObject><a href="https://evil.test">link</a><image href="https://evil.test/x"/><text>safe</text></svg>',
      bindFunctions: vi.fn(),
    });
    const result = await renderMermaid('flowchart TB\n A["Hello<br/>World"] --> B');
    expect(initialize).toHaveBeenCalledWith(
      expect.objectContaining({
        securityLevel: "strict",
        htmlLabels: false,
        maxEdges: 200,
        suppressErrorRendering: true,
      }),
    );
    expect(result).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    const clean = decodeURIComponent(result.split(",")[1]);
    expect(clean).toContain("<text>safe</text>");
    expect(clean).not.toMatch(/script|onload|foreignObject|href|<image|<a\b/);
    expect(document.querySelector(".mermaid-measurement")).toBeNull();
  });

  it("serializes rendering, uses unique IDs, cleans failed temporary DOM and continues the queue", async () => {
    let reject!: (error: Error) => void;
    render.mockImplementationOnce((_id, _source, host: HTMLElement) => {
      host.innerHTML = "<div>temporary failure</div>";
      return new Promise((_resolve, fail) => {
        reject = fail;
      });
    });
    const first = renderMermaid("flowchart TB\n A-->B");
    const failure = expect(first).rejects.toThrow("vendor failure");
    const second = renderMermaid("sequenceDiagram\n A->>B: Hello");
    await vi.waitFor(() => expect(render).toHaveBeenCalledTimes(1));
    expect(document.querySelectorAll(".mermaid-measurement")).toHaveLength(1);
    reject(new Error("vendor failure"));
    await failure;
    await expect(second).resolves.toContain("data:image/svg+xml");
    expect(render.mock.calls[0][0]).not.toBe(render.mock.calls[1][0]);
    expect(document.querySelector(".mermaid-measurement")).toBeNull();
  });
});
