import html2canvas from "html2canvas";
import {
  captureNativeScreenshot,
  writeSelfScreenshot,
  type ScreenshotMethod,
} from "../services/devBridgeEvents";

import { captureCompatibleColor } from "./captureColor";

const MAX_WHOLE_WINDOW_ELEMENTS = 8_000;

function assertWholeWindowCaptureBudget() {
  const elements = document.createTreeWalker(document, NodeFilter.SHOW_ELEMENT);
  for (let count = 0; elements.nextNode(); count += 1) {
    if (count === MAX_WHOLE_WINDOW_ELEMENTS) {
      throw new Error(
        `capture-self: whole-window self-dom capture exceeds the ${MAX_WHOLE_WINDOW_ELEMENTS}-element limit. Use a narrower CSS selector or the native method (macOS development builds only).`,
      );
    }
  }
}

function selectorRect(selector: string) {
  if (typeof selector !== "string" || !selector.trim())
    throw new Error("native-snapshot: selector must be a non-empty string");
  const target = document.querySelector(selector);
  if (!target) throw new Error(`native-snapshot: selector not found: ${selector}`);
  const { x, y, width, height, right, bottom } = target.getBoundingClientRect();
  if (width <= 0 || height <= 0) throw new Error("native-snapshot: selector has zero area");
  if (x < 0 || y < 0 || right > window.innerWidth || bottom > window.innerHeight)
    throw new Error("native-snapshot: selector is outside the viewport; scroll it into view first");
  return { x, y, width, height };
}

export async function captureScreenshot(
  outputPath: string,
  selector: string | undefined,
  options: { method?: unknown; defaultMethod: ScreenshotMethod; scale?: number },
) {
  const method = options.method === undefined ? options.defaultMethod : options.method;
  if (method === "self-dom") return captureSelfScreenshot(outputPath, selector, options);
  if (method !== "native") throw new Error('capture method must be "native" or "self-dom"');
  if (!import.meta.env.DEV)
    throw new Error("native-snapshot: only available in development builds");
  await document.fonts?.ready;
  return captureNativeScreenshot(outputPath, {
    scale: options.scale ?? window.devicePixelRatio,
    rect: selector === undefined ? undefined : selectorRect(selector),
  });
}

function normalizeCloneColors(clone: Document, target: HTMLElement) {
  const view = clone.defaultView;
  if (!view) throw new Error("capture-self clone has no window");
  const elements = new Set([
    clone.documentElement,
    clone.body,
    target,
    ...target.querySelectorAll<HTMLElement | SVGElement>("*"),
  ]);
  for (const element of elements) {
    const computed = view.getComputedStyle(element);
    const replacements = Array.from(computed, (property) => {
      const value = computed.getPropertyValue(property);
      return { property, value, replacement: captureCompatibleColor(value) };
    }).filter(({ value, replacement }) => value !== replacement);
    for (const { property, replacement } of replacements) {
      element.style.setProperty(property, replacement, "important");
    }
  }
}

function normalizeClosedDisclosures(target: HTMLElement) {
  const closedSelector = "details:not([open])";
  const disclosures = Array.from(target.querySelectorAll(closedSelector));
  if (target.matches(closedSelector)) disclosures.unshift(target);

  for (const disclosure of disclosures) {
    const summary = disclosure.querySelector(":scope > summary");
    for (const child of Array.from(disclosure.childNodes)) {
      if (child === summary) continue;
      if ("style" in child) {
        (child.style as CSSStyleDeclaration).setProperty("display", "none", "important");
      } else {
        child.remove();
      }
    }
  }
}

async function captureSelfScreenshot(
  outputPath: string,
  selector?: string,
  options: { scale?: number } = {},
) {
  if (!selector) assertWholeWindowCaptureBudget();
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
        normalizeClosedDisclosures(clonedTarget);
        normalizeCloneColors(clone, clonedTarget);
      },
    });
    return await writeSelfScreenshot(outputPath, canvas.toDataURL("image/png"));
  } finally {
    captureFrame.element?.remove();
  }
}
