import html2canvas, { type Options } from "html2canvas";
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

const TEXT_INPUT_TYPES = new Set(["text", "search", "email", "url", "tel", "number", "password"]);
type TextControl = HTMLInputElement | HTMLTextAreaElement;

function isTextControl(element: Element): element is TextControl {
  return (
    element.tagName === "TEXTAREA" ||
    (element.tagName === "INPUT" && TEXT_INPUT_TYPES.has((element as HTMLInputElement).type))
  );
}

function replaceFormText(control: TextControl, view: Window) {
  const placeholder = !control.value && control.placeholder;
  const value = control.type === "password" ? "•".repeat(control.value.length) : control.value;
  const text = value || placeholder;
  if (!text) return;

  const style = view.getComputedStyle(control);
  if (style.display === "none" || style.visibility !== "visible") return;
  const placeholderStyle = placeholder ? view.getComputedStyle(control, "::placeholder") : null;
  if (placeholderStyle && !placeholderStyle.color) {
    throw new Error("capture-self: could not read the form control's placeholder colour");
  }

  const clone = control.ownerDocument;
  const box = clone.createElement("div");
  if (control.id) box.id = control.id;
  if (control.className) box.className = control.className;
  for (const property of Array.from(style)) {
    box.style.setProperty(
      property,
      captureCompatibleColor(style.getPropertyValue(property)),
      "important",
    );
  }
  if (style.display === "inline") box.style.setProperty("display", "inline-block", "important");
  if (style.position === "static") {
    box.style.setProperty("position", "relative", "important");
    box.style.setProperty("inset", "auto", "important");
  }

  const viewport = clone.createElement("div");
  const multiline = control.tagName === "TEXTAREA";
  Object.assign(viewport.style, {
    position: "absolute",
    inset: `${style.paddingTop} ${style.paddingRight} ${style.paddingBottom} ${style.paddingLeft}`,
    overflow: "hidden",
    display: multiline ? "block" : "flex",
    alignItems: "center",
    whiteSpace: multiline && (control as HTMLTextAreaElement).wrap !== "off" ? "pre-wrap" : "pre",
    overflowWrap: "break-word",
  });
  const content = clone.createElement("div");
  Object.assign(content.style, {
    position: "relative",
    width: "100%",
    flexShrink: "0",
    left: `${-control.scrollLeft}px`,
    top: `${-control.scrollTop}px`,
    textIndent: style.textIndent,
  });
  if (placeholderStyle) {
    content.style.color = captureCompatibleColor(placeholderStyle.color);
    content.style.opacity = placeholderStyle.opacity;
  }
  content.textContent = text;
  viewport.append(content);
  box.append(viewport);
  control.replaceWith(box);
}

function normalizeFormText(view: Window, target: HTMLElement) {
  for (const control of target.querySelectorAll("input, textarea")) {
    if (isTextControl(control)) replaceFormText(control, view);
  }
}

function capturableTextChildren(parent: HTMLElement) {
  return Array.from(parent.children).filter(
    (child): child is TextControl =>
      isTextControl(child) && !child.hasAttribute("data-html2canvas-ignore"),
  );
}

async function captureSelfScreenshot(
  outputPath: string,
  selector?: string,
  options: { scale?: number } = {},
) {
  if (!selector) assertWholeWindowCaptureBudget();
  const target = selector ? document.querySelector<HTMLElement>(selector) : document.body;
  if (!target) throw new Error(`capture-self target not found: ${selector}`);
  const controlParent = isTextControl(target) ? target.parentElement : null;
  const renderTarget = controlParent ?? target;
  const controlIndex = controlParent
    ? capturableTextChildren(controlParent).findIndex((child) => child === target)
    : -1;
  const captureFrame: { element: Element | null } = { element: null };
  try {
    const renderOptions: Partial<Options> = {
      backgroundColor: captureCompatibleColor(
        window.getComputedStyle(document.body).backgroundColor || "#ffffff",
      ),
      logging: false,
      useCORS: true,
      ...(options.scale === undefined ? {} : { scale: options.scale }),
      windowWidth: window.innerWidth,
      windowHeight: window.innerHeight,
      onclone: (clone, clonedTarget) => {
        const view = clone.defaultView;
        if (!view) throw new Error("capture-self clone has no window");
        captureFrame.element = view.frameElement;
        normalizeClosedDisclosures(clonedTarget);
        if (controlParent) {
          const clonedControl = capturableTextChildren(clonedTarget)[controlIndex];
          if (!clonedControl)
            throw new Error(
              "capture-self: could not locate the selected form control in the clone",
            );
          const bounds = clonedControl.getBoundingClientRect();
          const parent = clonedTarget.getBoundingClientRect();
          const documentRoot =
            clonedTarget === clone.body || clonedTarget === clone.documentElement;
          Object.assign(renderOptions, {
            x: bounds.left - (documentRoot ? -view.scrollX : parent.left),
            y: bounds.top - (documentRoot ? -view.scrollY : parent.top),
            width: Math.ceil(bounds.width),
            height: Math.ceil(bounds.height),
          });
        }
        normalizeFormText(view, clonedTarget);
        normalizeCloneColors(clone, clonedTarget);
      },
    };
    const canvas = await html2canvas(renderTarget, renderOptions);
    return await writeSelfScreenshot(outputPath, canvas.toDataURL("image/png"));
  } finally {
    captureFrame.element?.remove();
  }
}
