import html2canvas from "html2canvas";
import { writeSelfScreenshot } from "../services/devBridgeEvents";

import { captureCompatibleColor } from "./captureColor";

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

/**
 * `scale` (demo captures only, T1897) sets output pixels per CSS pixel. Omitted, html2canvas
 * follows `devicePixelRatio`, exactly as ordinary smoke capture always has.
 */
export async function captureSelfScreenshot(
  outputPath: string,
  selector?: string,
  options: { scale?: number } = {},
) {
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
      ...(options.scale === undefined ? {} : { scale: options.scale }),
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
