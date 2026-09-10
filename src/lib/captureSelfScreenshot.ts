import html2canvas from "html2canvas";
import { writeSelfScreenshot } from "../services/devBridgeEvents";

const CSS_NUMBER = "[+-]?(?:\\d*\\.\\d+|\\d+\\.?\\d*)(?:e[+-]?\\d+)?%?";
const SRGB_COLOR = new RegExp(
  `^color\\(srgb\\s+(${CSS_NUMBER})\\s+(${CSS_NUMBER})\\s+(${CSS_NUMBER})(?:\\s*\\/\\s*(${CSS_NUMBER}))?\\s*\\)$`,
  "i",
);

/** Only adapt in-gamut sRGB; other color spaces/syntax remain renderer errors. */
export function captureCompatibleColor(value: string): string {
  const match = SRGB_COLOR.exec(value.trim());
  if (!match) return value;
  const channels = match
    .slice(1, 4)
    .concat(match[4] ?? "1")
    .map((channel) => {
      const number = Number.parseFloat(channel);
      return channel.endsWith("%") ? number / 100 : number;
    });
  if (channels.some((channel) => !Number.isFinite(channel) || channel < 0 || channel > 1)) {
    return value;
  }
  const [red, green, blue, alpha] = channels;
  return `rgba(${red * 255}, ${green * 255}, ${blue * 255}, ${alpha})`;
}

function normalizeCloneColors(clone: Document, target: HTMLElement) {
  const view = clone.defaultView;
  if (!view) throw new Error("capture-self clone has no window");
  // html2canvas also parses document/body backgrounds for subtree captures.
  const elements = new Set([
    clone.documentElement,
    clone.body,
    target,
    ...target.querySelectorAll<HTMLElement | SVGElement>("*"),
  ]);
  for (const element of elements) {
    const computed = view.getComputedStyle(element);
    // Snapshot before setting color, which can affect other currentColor values.
    const replacements = Array.from(computed, (property) => {
      const value = computed.getPropertyValue(property);
      return { property, value, replacement: captureCompatibleColor(value) };
    }).filter(({ value, replacement }) => value !== replacement);
    for (const { property, replacement } of replacements) {
      element.style.setProperty(property, replacement, "important");
    }
  }
}

export async function captureSelfScreenshot(outputPath: string, selector?: string) {
  const target = selector ? document.querySelector<HTMLElement>(selector) : document.body;
  if (!target) throw new Error(`capture-self target not found: ${selector}`);
  const captureFrame: { element: Element | null } = { element: null };
  try {
    const canvas = await html2canvas(target, {
      backgroundColor: captureCompatibleColor(
        window.getComputedStyle(document.body).backgroundColor || "#ffffff",
      ),
      logging: false,
      useCORS: true,
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      onclone: (clone, clonedTarget) => {
        captureFrame.element = clone.defaultView?.frameElement ?? null;
        normalizeCloneColors(clone, clonedTarget);
      },
    });
    return await writeSelfScreenshot(outputPath, canvas.toDataURL("image/png"));
  } finally {
    // html2canvas removes its iframe on success, but not on a rendering rejection.
    // Only remove this capture's frame; never touch another concurrent capture.
    captureFrame.element?.remove();
  }
}
