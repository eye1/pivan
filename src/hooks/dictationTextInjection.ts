import { createDictationSpacingState, prepareDictationText } from "../lib/dictation";

type TextInjector = (text: string) => void;

let nativeInputValueSetter: ((this: HTMLInputElement, value: string) => void) | null = null;
let nativeTextareaValueSetter: ((this: HTMLTextAreaElement, value: string) => void) | null = null;
let monacoInjector: TextInjector | null = null;
let spacingState = createDictationSpacingState();

function getNativeInputValueSetter(): (this: HTMLInputElement, value: string) => void {
  if (!nativeInputValueSetter) {
    const desc = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
    nativeInputValueSetter =
      (desc?.set as (this: HTMLInputElement, value: string) => void) ?? (() => {});
  }
  return nativeInputValueSetter;
}

function getNativeTextareaValueSetter(): (this: HTMLTextAreaElement, value: string) => void {
  if (!nativeTextareaValueSetter) {
    const desc = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value");
    nativeTextareaValueSetter =
      (desc?.set as (this: HTMLTextAreaElement, value: string) => void) ?? (() => {});
  }
  return nativeTextareaValueSetter;
}

export function registerMonacoInjector(fn: TextInjector): () => void {
  monacoInjector = fn;
  return () => {
    monacoInjector = null;
  };
}

function isMonacoFocused(): boolean {
  const el = document.activeElement;
  return el !== null && el.closest(".monaco-editor") !== null;
}

function injectIntoDomElement(text: string): boolean {
  const el = document.activeElement;
  if (!el || !(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const before = el.value.slice(0, start);
    const after = el.value.slice(end);
    const newValue = before + text + after;
    if (el instanceof HTMLTextAreaElement) {
      getNativeTextareaValueSetter().call(el, newValue);
    } else {
      getNativeInputValueSetter().call(el, newValue);
    }
    const newPos = start + text.length;
    el.setSelectionRange(newPos, newPos);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  if (el.isContentEditable) {
    return document.execCommand("insertText", false, text);
  }
  return false;
}

export function injectText(text: string): void {
  const prepared = prepareDictationText(text, spacingState);
  spacingState = prepared.state;
  if (isMonacoFocused() && monacoInjector) {
    monacoInjector(prepared.text);
    return;
  }
  injectIntoDomElement(prepared.text);
}

/** @public test utility — resets injection state between test runs */
export function _resetInjectionState() {
  spacingState = createDictationSpacingState();
  nativeInputValueSetter = null;
  nativeTextareaValueSetter = null;
}
