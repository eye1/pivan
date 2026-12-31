import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";
import { deliverKeyCommand } from "./devBridgeKeys";

const DEFAULT_WAIT_TIMEOUT_MS = 5_000;
const WAIT_POLL_MS = 50;

function sleep(ms: number) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function selectorTarget(selector: string, index = 0): HTMLElement | null {
  return document.querySelectorAll<HTMLElement>(selector).item(index);
}

function pageText(selector?: string): string {
  const root = selector ? document.querySelector<HTMLElement>(selector) : document.body;
  const visibleText = root?.innerText ?? "";
  return visibleText || root?.textContent || "";
}

function setInputValue(target: HTMLElement, value: string): boolean {
  if (target instanceof HTMLInputElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(target, value);
  } else if (target instanceof HTMLTextAreaElement) {
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
    setter?.call(target, value);
  } else if (target instanceof HTMLSelectElement) {
    if (
      target.disabled ||
      !Array.from(target.options).some((option) => option.value === value && !option.disabled)
    )
      return false;
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
    setter?.call(target, value);
  } else {
    return false;
  }
  target.dispatchEvent(new Event("input", { bubbles: true }));
  target.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

function pointerSelector({
  event,
  selector,
  x,
  y,
}: Extract<DevBridgeCommand, { type: "pointer-selector" }>): DevBridgeResult {
  if (!import.meta.env.DEV) return fail("pointer-selector requires development mode");
  if (
    ![
      "pointerover",
      "pointerout",
      "pointerdown",
      "pointerup",
      "mousemove",
      "mousedown",
      "mouseover",
      "mouseout",
    ].includes(event)
  ) {
    return fail("pointer-selector requires a supported pointer or mouse event");
  }
  if (!selector) return fail("pointer-selector requires selector");
  const target = selectorTarget(selector);
  if (!target) return fail("pointer-selector target not found", { selector });
  if (event === "mouseover" || event === "mouseout") {
    target.dispatchEvent(new MouseEvent(event, { bubbles: true, cancelable: true }));
    return { ok: true, selector, event };
  }
  if (event === "mousemove" || event === "mousedown") {
    const rect = target.getBoundingClientRect();
    if (
      typeof x !== "number" ||
      typeof y !== "number" ||
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < 0 ||
      y < 0 ||
      x > rect.width ||
      y > rect.height
    ) {
      return fail("mouse coordinates must be within the target");
    }
    const hit =
      event === "mousedown" ? document.elementFromPoint(rect.left + x, rect.top + y) : target;
    if (!hit || !target.contains(hit)) return fail("mouse coordinates do not hit the target");
    const mouseEvent = new MouseEvent(event, {
      bubbles: true,
      cancelable: true,
      button: 0,
      buttons: Number(event === "mousedown"),
      clientX: rect.left + x,
      clientY: rect.top + y,
    });
    hit.dispatchEvent(mouseEvent);
    return { ok: true, selector, event, x, y, defaultPrevented: mouseEvent.defaultPrevented };
  }
  target.dispatchEvent(
    new PointerEvent(event, {
      bubbles: true,
      cancelable: true,
      pointerId: 1,
      pointerType: "mouse",
      isPrimary: true,
      buttons: Number(event === "pointerdown"),
    }),
  );
  return { ok: true, selector, event };
}

function scrollSelector(
  command: Extract<DevBridgeCommand, { type: "scroll-selector" }>,
): DevBridgeResult {
  if (!command.selector) return fail("scroll-selector requires selector");
  const index = command.index ?? 0;
  const target = selectorTarget(command.selector, index);
  if (!target)
    return fail("scroll-selector target not found", { selector: command.selector, index });
  if (command.wheelDeltaY !== undefined) {
    if (!Number.isFinite(command.wheelDeltaY)) return fail("wheelDeltaY must be finite");
    target.dispatchEvent(new WheelEvent("wheel", { bubbles: true, deltaY: command.wheelDeltaY }));
  }
  if (typeof command.scrollTop === "number") target.scrollTop = command.scrollTop;
  if (typeof command.scrollLeft === "number") target.scrollLeft = command.scrollLeft;
  target.dispatchEvent(new Event("scroll", { bubbles: true }));
  return {
    ok: true,
    selector: command.selector,
    index,
    ...elementBox(target),
    scrollLeft: target.scrollLeft,
    syntheticWheel: command.wheelDeltaY !== undefined,
    documentVisibility: document.visibilityState,
  };
}

function bytesFromBase64(dataBase64: string): Uint8Array<ArrayBuffer> {
  const raw = atob(dataBase64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function dispatchTestImagePaste(
  target: HTMLElement,
  name = "pivan-smoke.png",
  mimeType = "image/png",
  dataBase64 = "iVBORw0KGgo=",
  clipboardText = "",
): { defaultPrevented: boolean; value: string } | null {
  if (!(target instanceof HTMLTextAreaElement)) return null;
  const file = new File([bytesFromBase64(dataBase64)], name, { type: mimeType });
  const item = {
    kind: "file",
    type: mimeType,
    getAsFile: () => file,
  };
  const event = new ClipboardEvent("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", {
    configurable: true,
    value: { items: [item], files: [file], getData: () => clipboardText },
  });
  target.dispatchEvent(event);
  return { defaultPrevented: event.defaultPrevented, value: target.value };
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = DEFAULT_WAIT_TIMEOUT_MS,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    if (predicate()) return true;
    await sleep(WAIT_POLL_MS);
  }
  return predicate();
}

export function isElementHidden(element: HTMLElement): boolean {
  if (element.hidden || element.getAttribute("aria-hidden") === "true") return true;
  const style = window.getComputedStyle(element);
  return style.display === "none" || style.visibility === "hidden";
}

export function countVisible(selector: string) {
  const elements = Array.from(document.querySelectorAll<HTMLElement>(selector));
  const hidden = elements.filter(isElementHidden).length;
  return { total: elements.length, visible: elements.length - hidden, hidden };
}

export function elementBox(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return {
    className: element.className,
    visible: !isElementHidden(element),
    scrollTop: element.scrollTop,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    width: Math.round(rect.width),
    height: Math.round(rect.height),
  };
}

function selectElementText(target: HTMLElement, text?: string): string | null {
  const selection = window.getSelection();
  if (!selection) {
    return null;
  }

  const range = document.createRange();
  if (text) {
    const walker = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
    let node = walker.nextNode();
    while (node) {
      const value = node.textContent ?? "";
      const start = value.indexOf(text);
      if (start >= 0) {
        range.setStart(node, start);
        range.setEnd(node, start + text.length);
        selection.removeAllRanges();
        selection.addRange(range);
        return text;
      }
      node = walker.nextNode();
    }
    return null;
  }

  range.selectNodeContents(target);
  selection.removeAllRanges();
  selection.addRange(range);
  return selection.toString();
}

export async function handleDevBridgeDom(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "focus-selector"
        | "press-escape-selector"
        | "press-ctrl-c-selector"
        | "press-enter-selector"
        | "press-arrow-selector"
        | "press-editor-shortcut"
        | "click-selector"
        | "contextmenu-selector"
        | "pointer-selector"
        | "select-text"
        | "set-input-value"
        | "paste-test-image"
        | "scroll-selector"
        | "assert-selector"
        | "assert-text"
        | "wait-for-selector"
        | "wait-for-text";
    }
  >,
): Promise<DevBridgeResult> {
  switch (command.type) {
    case "focus-selector":
    case "press-escape-selector":
    case "press-ctrl-c-selector":
    case "press-enter-selector":
    case "press-arrow-selector":
    case "press-editor-shortcut":
      return deliverKeyCommand(command);
    case "click-selector": {
      if (!command.selector) {
        return fail("click-selector requires selector");
      }
      const index = command.index ?? 0;
      const target = selectorTarget(command.selector, index);
      if (!target) {
        return fail("click-selector target not found", { selector: command.selector, index });
      }
      target.click();
      return { ok: true, selector: command.selector, index };
    }
    case "contextmenu-selector": {
      if (!command.selector) {
        return fail("contextmenu-selector requires selector");
      }
      const index = command.index ?? 0;
      const target = selectorTarget(command.selector, index);
      if (!target) {
        return fail("contextmenu-selector target not found", {
          selector: command.selector,
          index,
        });
      }
      target.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          button: 2,
          buttons: 2,
          clientX: target.getBoundingClientRect().left + 8,
          clientY: target.getBoundingClientRect().top + 8,
        }),
      );
      return { ok: true, selector: command.selector, index };
    }
    case "pointer-selector":
      return pointerSelector(command);
    case "select-text": {
      if (!command.selector) {
        return fail("select-text requires selector");
      }
      const index = command.index ?? 0;
      const target = selectorTarget(command.selector, index);
      if (!target) {
        return fail("select-text target not found", { selector: command.selector, index });
      }
      const selectedText = selectElementText(target, command.text);
      if (!selectedText) {
        return fail("select-text found no selectable text", {
          selector: command.selector,
          index,
          text: command.text ?? null,
        });
      }
      return { ok: true, selector: command.selector, index, selectedText };
    }
    case "set-input-value": {
      if (!command.selector) {
        return fail("set-input-value requires selector");
      }
      const index = command.index ?? 0;
      const target = selectorTarget(command.selector, index);
      if (!target) {
        return fail("set-input-value target not found", { selector: command.selector, index });
      }
      const value = command.value ?? "";
      if (!setInputValue(target, value)) {
        return fail("set-input-value requires an input, textarea or available select option", {
          selector: command.selector,
          index,
          tagName: target.tagName,
        });
      }
      return { ok: true, selector: command.selector, index, value };
    }
    case "paste-test-image": {
      if (!command.selector) {
        return fail("paste-test-image requires selector");
      }
      const index = command.index ?? 0;
      const target = selectorTarget(command.selector, index);
      if (!target) {
        return fail("paste-test-image target not found", { selector: command.selector, index });
      }
      const paste = dispatchTestImagePaste(
        target,
        command.name,
        command.mimeType,
        command.dataBase64,
        command.clipboardText,
      );
      if (!paste) {
        return fail("paste-test-image target is not a textarea", {
          selector: command.selector,
          index,
          tagName: target.tagName,
        });
      }
      return {
        ok: true,
        selector: command.selector,
        index,
        name: command.name ?? "pivan-smoke.png",
        mimeType: command.mimeType ?? "image/png",
        ...paste,
      };
    }
    case "scroll-selector":
      return scrollSelector(command);
    case "assert-selector": {
      if (!command.selector) {
        return fail("assert-selector requires selector");
      }
      const index = command.index ?? 0;
      const target = selectorTarget(command.selector, index);
      if (!target) return fail("selector not found", { selector: command.selector, index });
      const bounds = target.getBoundingClientRect();
      const style = window.getComputedStyle(target);
      return {
        ok: true,
        selector: command.selector,
        index,
        bounds: {
          x: bounds.x,
          y: bounds.y,
          width: bounds.width,
          height: bounds.height,
        },
        clientWidth: target.clientWidth,
        scrollWidth: target.scrollWidth,
        style: Object.fromEntries(
          [
            "padding-top",
            "padding-bottom",
            "padding-left",
            "padding-right",
            "row-gap",
            "column-gap",
            "font-size",
            "line-height",
            "min-height",
          ].map((property) => [property, style.getPropertyValue(property)]),
        ),
      };
    }
    case "assert-text": {
      if (!command.text) {
        return fail("assert-text requires text");
      }
      const found = pageText(command.selector).includes(command.text);
      return found
        ? { ok: true, text: command.text, selector: command.selector ?? null }
        : fail("text not found", { text: command.text, selector: command.selector ?? null });
    }
    case "wait-for-selector": {
      if (!command.selector) {
        return fail("wait-for-selector requires selector");
      }
      const index = command.index ?? 0;
      const found = await waitUntil(
        () => Boolean(selectorTarget(command.selector!, index)),
        command.timeoutMs,
      );
      return found
        ? { ok: true, selector: command.selector, index }
        : fail("selector wait timed out", { selector: command.selector, index });
    }
    case "wait-for-text": {
      if (!command.text) {
        return fail("wait-for-text requires text");
      }
      const found = await waitUntil(
        () => pageText(command.selector).includes(command.text!),
        command.timeoutMs,
      );
      return found
        ? { ok: true, text: command.text, selector: command.selector ?? null }
        : fail("text wait timed out", {
            text: command.text,
            selector: command.selector ?? null,
          });
    }
  }
}
