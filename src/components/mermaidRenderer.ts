import DOMPurify from "dompurify";

const MAX_SOURCE_LENGTH = 20_000;
let nextRenderId = 0;
let renderQueue: Promise<unknown> = Promise.resolve();

function validateSource(source: string) {
  if (!source.trim()) throw new Error("The Mermaid block is empty.");
  if (source.length > MAX_SOURCE_LENGTH || source.split("\n").length > 400) {
    throw new Error("This diagram exceeds the preview size limit.");
  }
  // App-owned configuration only. Restrict resource/style/interaction syntax before
  // Mermaid creates its temporary measurement DOM, not merely after serialization.
  const withoutBreaks = source.replace(/<br\s*\/?\s*>/gi, "");
  if (
    /%%\s*\{|^\s*---|\b(?:click|classDef|linkStyle|style|links?)\b|@|url\s*\(|(?:https?|file|data|javascript):|\]\s*\(/im.test(
      source,
    ) ||
    /<[a-z/!?]|&(?:#|[a-z])|#[\w]+;/i.test(withoutBreaks)
  ) {
    throw new Error("Configuration, HTML, styles, resources and diagram links are not supported.");
  }
  const code = source.replace(/^\s*%%[^\n]*$/gm, "").trimStart();
  if (!/^(?:flowchart\b|graph\b|sequenceDiagram\b)/.test(code)) {
    throw new Error("This preview supports Mermaid flowcharts and sequence diagrams.");
  }
}

async function renderDiagram(source: string): Promise<string> {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "dark",
    fontFamily: "sans-serif",
    htmlLabels: false,
    flowchart: { htmlLabels: false, useMaxWidth: false },
    sequence: { useMaxWidth: false },
    maxTextSize: MAX_SOURCE_LENGTH,
    maxEdges: 200,
    suppressErrorRendering: true,
  });
  const host = document.createElement("div");
  host.className = "mermaid-measurement";
  host.setAttribute("aria-hidden", "true");
  document.body.append(host);
  try {
    const { svg } = await mermaid.render(`pivan-mermaid-${++nextRenderId}`, source, host);
    const clean = DOMPurify.sanitize(svg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: ["a", "foreignObject", "image", "use", "script", "animate", "set"],
      FORBID_ATTR: ["href", "xlink:href"],
    });
    // The final SVG is an image, never executable app DOM. SVG image contexts
    // disable scripts, navigation and external subresources; no bindFunctions call.
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(clean)}`;
  } finally {
    host.remove();
  }
}

export function renderMermaid(source: string): Promise<string> {
  try {
    validateSource(source);
  } catch (error) {
    return Promise.reject(error);
  }
  // Mermaid has shared configuration and a mutable parser/render registry.
  // Serialize the whole initialize/render/cleanup transaction, including failures.
  const result = renderQueue.then(() => renderDiagram(source));
  renderQueue = result.catch(() => undefined);
  return result;
}
