import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installNativeEditMenu } from "../hooks/nativeEditMenu";
import {
  registerNativeEditMenuTarget,
  type NativeEditMenuAction,
  type NativeEditMenuState,
} from "../services/nativeEditMenu";

const native = vi.hoisted(() => ({
  action: null as ((action: NativeEditMenuAction) => void) | null,
  emit: vi.fn().mockResolvedValue(undefined),
  stop: vi.fn(),
}));
vi.mock("@tauri-apps/api/event", () => ({
  emit: native.emit,
  listen: vi.fn(async (_event, callback) => {
    native.action = (action) => callback({ payload: action });
    return native.stop;
  }),
}));
let dispose: (() => void) | undefined;
let unregister: (() => void) | undefined;
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};
const stateCalls = () =>
  native.emit.mock.calls.filter(([event]) => event === "native-edit-menu-state");
const latestState = (): NativeEditMenuState => stateCalls()[stateCalls().length - 1]![1];
const unavailable = { selectAll: false };
function select(element: Element) {
  const range = document.createRange();
  range.selectNodeContents(element);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  document.dispatchEvent(new Event("selectionchange"));
}
beforeEach(() => {
  native.emit.mockClear();
  native.stop.mockClear();
  document.body.innerHTML =
    '<aside>Unrelated navigation</aside><div class="markdown-preview"><p>First paragraph</p><p>Second paragraph</p></div><input value="Editable value" />';
  Object.defineProperty(document, "execCommand", { configurable: true, value: vi.fn(() => true) });
  dispose = installNativeEditMenu();
});
afterEach(async () => {
  unregister?.();
  unregister = undefined;
  dispose?.();
  dispose = undefined;
  window.getSelection()?.removeAllRanges();
  await settle();
  document.body.innerHTML = "";
});

describe("native Select All focus routing", () => {
  it("selects only the selected preview, never unrelated navigation", async () => {
    select(document.querySelector("p")!);
    await settle();
    expect(latestState()).toEqual({ selectAll: true });
    native.action!("selectAll");
    expect(window.getSelection()!.toString()).toBe("First paragraphSecond paragraph");
    expect(document.execCommand).not.toHaveBeenCalled();
  });
  it("uses a selected dialog and refuses stale selection after focus moves", async () => {
    const dialog = document.createElement("div");
    dialog.setAttribute("role", "dialog");
    dialog.innerHTML = "<span>Dialog text</span><span>Other dialog text</span>";
    document.body.append(dialog);
    select(dialog.firstElementChild!);
    await settle();
    native.action!("selectAll");
    expect(window.getSelection()!.toString()).toBe("Dialog textOther dialog text");
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    await settle();
    expect(latestState()).toEqual(unavailable);
    const original = window.getSelection()!.toString();
    native.action!("selectAll");
    expect(window.getSelection()!.toString()).toBe(original);
  });
  it("selects a focused writable or readonly field without editing it", async () => {
    const input = document.querySelector("input")!;
    input.focus();
    await settle();
    expect(latestState()).toEqual({ selectAll: true });
    native.action!("selectAll");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    input.readOnly = true;
    input.setSelectionRange(0, 0);
    native.action!("selectAll");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    expect(input.value).toBe("Editable value");
    expect(document.execCommand).not.toHaveBeenCalled();
  });
  it("refuses disabled and non-text field selection", async () => {
    const input = document.querySelector("input")!;
    input.focus();
    input.disabled = true;
    native.action!("selectAll");
    expect(input.selectionEnd).not.toBe(input.value.length);
    input.disabled = false;
    input.type = "number";
    document.dispatchEvent(new Event("input"));
    await settle();
    expect(latestState()).toEqual(unavailable);
  });
  it("uses the live model's selection callback and refuses empty, blurred and released models", async () => {
    const execute = vi.fn();
    let focused = true;
    let state = unavailable;
    unregister = registerNativeEditMenuTarget({
      isFocused: () => focused,
      availability: () => state,
      execute,
    });
    await settle();
    native.action!("selectAll");
    expect(execute).not.toHaveBeenCalled();
    state = { selectAll: true };
    native.action!("selectAll");
    expect(execute).toHaveBeenCalledExactlyOnceWith("selectAll");
    focused = false;
    native.action!("selectAll");
    expect(execute).toHaveBeenCalledTimes(1);
    focused = true;
    unregister();
    native.action!("selectAll");
    expect(execute).toHaveBeenCalledTimes(1);
  });
  it("never routes hidden history actions or unknown payloads, even with a focused target", async () => {
    const execute = vi.fn();
    unregister = registerNativeEditMenuTarget({
      isFocused: () => true,
      availability: () => ({ selectAll: true }),
      execute,
    });
    await settle();
    for (const action of ["undo", "redo", "copy", { selectAll: true }])
      native.action!(action as NativeEditMenuAction);
    expect(execute).not.toHaveBeenCalled();
    expect(document.execCommand).not.toHaveBeenCalled();
  });
  it("does not release a replacement editor when an old editor disposes late", async () => {
    const old = registerNativeEditMenuTarget({
      isFocused: () => true,
      availability: () => ({ selectAll: true }),
      execute: vi.fn(),
    });
    const execute = vi.fn();
    unregister = registerNativeEditMenuTarget({
      isFocused: () => true,
      availability: () => ({ selectAll: true }),
      execute,
    });
    old();
    await settle();
    native.action!("selectAll");
    expect(execute).toHaveBeenCalledExactlyOnceWith("selectAll");
  });
  it("refuses DOM fallthrough for unregistered Monaco input", async () => {
    document.body.innerHTML = '<div class="monaco-editor"><textarea>Editor</textarea></div>';
    document.querySelector("textarea")!.focus();
    await settle();
    expect(latestState()).toEqual(unavailable);
    native.action!("selectAll");
    expect(document.execCommand).not.toHaveBeenCalled();
  });
  it("tears down listeners and disables availability", async () => {
    select(document.querySelector("p")!);
    await settle();
    dispose!();
    dispose = undefined;
    await settle();
    expect(native.stop).toHaveBeenCalledOnce();
    expect(latestState()).toEqual(unavailable);
    native.action!("selectAll");
    expect(window.getSelection()!.toString()).toBe("First paragraph");
  });
  it("publishes final disabled availability after an in-flight update settles", async () => {
    await settle();
    let resolve!: () => void;
    native.emit.mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    select(document.querySelector("p")!);
    await settle();
    expect(latestState().selectAll).toBe(true);
    dispose!();
    dispose = undefined;
    resolve();
    await settle();
    expect(latestState()).toEqual(unavailable);
  });
  it("unsubscribes when registration resolves after disposal", async () => {
    const { listen } = await import("@tauri-apps/api/event");
    dispose!();
    let resolve!: (stop: () => void) => void;
    vi.mocked(listen).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    dispose = installNativeEditMenu();
    dispose();
    dispose = undefined;
    const stop = vi.fn();
    resolve(stop);
    await settle();
    expect(stop).toHaveBeenCalledOnce();
  });
});
