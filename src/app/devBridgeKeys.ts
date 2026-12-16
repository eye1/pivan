import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";
import { fail } from "./devBridgeFailure";

function arrowFocusError(key: unknown, requireFocus: unknown, target: HTMLElement): string | null {
  if (key !== "ArrowUp" && key !== "ArrowDown")
    return "press-arrow-selector requires ArrowUp or ArrowDown";
  if (requireFocus !== undefined && typeof requireFocus !== "boolean") {
    return "press-arrow-selector requireFocus must be boolean";
  }
  return requireFocus && document.activeElement !== target
    ? "press-arrow-selector target is not the active element"
    : null;
}

export function deliverKeyCommand(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "focus-selector"
        | "press-escape-selector"
        | "press-ctrl-c-selector"
        | "press-enter-selector"
        | "press-arrow-selector"
        | "press-editor-shortcut";
    }
  >,
): DevBridgeResult {
  const { selector, type } = command;
  const index = command.index === undefined ? 0 : command.index;
  if (typeof selector !== "string" || !selector.trim()) {
    return fail(`${type} requires a nonempty selector`);
  }
  if (!Number.isSafeInteger(index) || index < 0) {
    return fail(`${type} requires a nonnegative integer index`);
  }
  let target: HTMLElement | null;
  try {
    target = document.querySelectorAll<HTMLElement>(selector)[index] ?? null;
  } catch {
    return fail(`${type} invalid CSS selector`);
  }
  if (!(target instanceof HTMLElement)) {
    return fail(`${type} HTML target not found`, { index });
  }
  if (type === "focus-selector") {
    target.focus();
    return document.activeElement === target
      ? { ok: true, selector, index, focused: true }
      : fail(`${type} focus did not land on target`, { index });
  }
  if (type === "press-arrow-selector") {
    const focusError = arrowFocusError(command.key, command.requireFocus, target);
    if (focusError) return fail(focusError, { index });
  }
  if (
    type === "press-enter-selector" &&
    command.altKey !== undefined &&
    typeof command.altKey !== "boolean"
  ) {
    return fail(`${type} altKey must be boolean`, { index });
  }
  if (
    type === "press-editor-shortcut" &&
    !["1", "2", "3", "4", "5", "6", "7", "N", "e"].some((key) => key === command.key)
  ) {
    return fail(`${type} requires 1–7, N or e`, { index });
  }
  if (type === "press-ctrl-c-selector" && !(target instanceof HTMLTextAreaElement)) {
    return fail(`${type} target is not a textarea`, { index });
  }
  const key =
    type === "press-arrow-selector" || type === "press-editor-shortcut"
      ? command.key
      : type === "press-enter-selector"
        ? "Enter"
        : type === "press-ctrl-c-selector"
          ? "c"
          : "Escape";
  const event = new KeyboardEvent("keydown", {
    key,
    code: type === "press-ctrl-c-selector" ? "KeyC" : key,
    bubbles: true,
    cancelable: true,
    ...(type === "press-enter-selector" ? { altKey: command.altKey === true } : {}),
    ...(type === "press-ctrl-c-selector" ? { ctrlKey: true } : {}),
    ...(type === "press-editor-shortcut" ? { metaKey: true, shiftKey: key === "N" } : {}),
  });
  target.dispatchEvent(event);
  return {
    ok: true,
    selector,
    index,
    ...(type === "press-escape-selector" ? { escapeDispatched: true } : { keyDispatched: key }),
    ...(type === "press-enter-selector" ? { altKey: command.altKey === true } : {}),
    defaultPrevented: event.defaultPrevented,
    isTrusted: event.isTrusted,
  };
}
