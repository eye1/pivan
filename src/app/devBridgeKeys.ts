import type { DevBridgeCommand, DevBridgeResult } from "../services/devBridgeEvents";

function fail(message: string, extra: Record<string, unknown> = {}): DevBridgeResult {
  console.warn(`[dev-bridge] ${message}`, extra);
  return { ok: false, error: message, ...extra };
}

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

/** Synthetic focus and key delivery to one addressed element; never trusted native input. */
export function deliverKeyCommand(
  command: Extract<
    DevBridgeCommand,
    {
      type:
        | "focus-selector"
        | "press-escape-selector"
        | "press-enter-selector"
        | "press-arrow-selector";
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
  const key =
    type === "press-arrow-selector"
      ? command.key
      : type === "press-enter-selector"
        ? "Enter"
        : "Escape";
  const event = new KeyboardEvent("keydown", {
    key,
    code: key,
    bubbles: true,
    cancelable: true,
    ...(type === "press-enter-selector" ? { altKey: command.altKey === true } : {}),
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
