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
const unavailable = { selectAll: false, undo: false, redo: false };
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
  Object.defineProperty(document, "queryCommandEnabled", {
    configurable: true,
    value: vi.fn(() => false),
  });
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
describe("visible selection and hidden history-key focus routing", () => {
  it("selects only the preview and refuses history on readonly content", async () => {
    select(document.querySelector("p")!);
    await settle();
    expect(latestState()).toEqual({ ...unavailable, selectAll: true });
    native.action!("selectAll");
    expect(window.getSelection()!.toString()).toBe("First paragraphSecond paragraph");
    native.action!("undo");
    expect(document.execCommand).not.toHaveBeenCalled();
  });
  it("uses a selected dialog and refuses stale selection when focus moves", async () => {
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
  it("selects a field and delegates its existing available keyboard history exactly once", async () => {
    const input = document.querySelector("input")!;
    vi.mocked(document.queryCommandEnabled).mockImplementation((command) => command === "undo");
    input.focus();
    await settle();
    expect(latestState()).toEqual({ selectAll: true, undo: true, redo: false });
    native.action!("selectAll");
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    native.action!("undo");
    native.action!("redo");
    expect(document.execCommand).toHaveBeenCalledExactlyOnceWith("undo");
  });
  it("never mutates readonly/disabled/nontext fields", async () => {
    const input = document.querySelector("input")!;
    vi.mocked(document.queryCommandEnabled).mockReturnValue(true);
    input.readOnly = true;
    input.focus();
    await settle();
    expect(latestState()).toEqual({ ...unavailable, selectAll: true });
    native.action!("undo");
    native.action!("redo");
    expect(document.execCommand).not.toHaveBeenCalled();
    input.disabled = true;
    native.action!("selectAll");
    expect(input.selectionEnd).not.toBe(input.value.length);
    input.disabled = false;
    input.type = "number";
    document.dispatchEvent(new Event("input"));
    await settle();
    expect(latestState()).toEqual(unavailable);
  });
  it("uses live model history and refuses unavailable/blurred/released owners", async () => {
    const execute = vi.fn();
    let focused = true;
    let state = { ...unavailable, selectAll: true, undo: true };
    unregister = registerNativeEditMenuTarget({
      isFocused: () => focused,
      availability: () => state,
      execute,
    });
    await settle();
    native.action!("undo");
    native.action!("redo");
    expect(execute).toHaveBeenCalledExactlyOnceWith("undo");
    state = { ...unavailable, selectAll: true, redo: true };
    native.action!("redo");
    expect(execute).toHaveBeenLastCalledWith("redo");
    focused = false;
    native.action!("undo");
    expect(execute).toHaveBeenCalledTimes(2);
    focused = true;
    unregister();
    native.action!("undo");
    expect(execute).toHaveBeenCalledTimes(2);
  });
  it("rejects unknown payloads without invoking an available model", async () => {
    const execute = vi.fn();
    unregister = registerNativeEditMenuTarget({
      isFocused: () => true,
      availability: () => ({ selectAll: true, undo: true, redo: true }),
      execute,
    });
    await settle();
    for (const action of ["copy", { selectAll: true }])
      native.action!(action as NativeEditMenuAction);
    expect(execute).not.toHaveBeenCalled();
  });
  it("does not release the replacement when an old editor disposes late", async () => {
    const old = registerNativeEditMenuTarget({
      isFocused: () => true,
      availability: () => ({ ...unavailable, undo: true }),
      execute: vi.fn(),
    });
    const execute = vi.fn();
    unregister = registerNativeEditMenuTarget({
      isFocused: () => true,
      availability: () => ({ ...unavailable, undo: true }),
      execute,
    });
    old();
    await settle();
    native.action!("undo");
    expect(execute).toHaveBeenCalledExactlyOnceWith("undo");
  });
  it("refuses DOM history fallthrough for unregistered Monaco", async () => {
    document.body.innerHTML = '<div class="monaco-editor"><textarea>Editor</textarea></div>';
    vi.mocked(document.queryCommandEnabled).mockReturnValue(true);
    document.querySelector("textarea")!.focus();
    await settle();
    expect(latestState()).toEqual(unavailable);
    native.action!("undo");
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
  it("publishes disabled availability after an in-flight update", async () => {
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
  it("unsubscribes if registration resolves after disposal", async () => {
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
