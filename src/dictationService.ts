// DictationService — text injection with inter-chunk space tracking.
// Components register surface-specific callbacks via registerMonacoInjector /
// registerTerminalInjector. injectText routes to the focused surface.

type TextInjector = (text: string) => void;

let monacoInjector: TextInjector | null = null;
let terminalInjector: TextInjector | null = null;

export function registerMonacoInjector(fn: TextInjector): () => void {
  monacoInjector = fn;
  return () => { monacoInjector = null; };
}

export function registerTerminalInjector(fn: TextInjector): () => void {
  terminalInjector = fn;
  return () => { terminalInjector = null; };
}

function isMonacoFocused(): boolean {
  const el = document.activeElement;
  return el !== null && (el.closest(".monaco-editor") !== null || el.closest(".monaco-diff-editor") !== null);
}

function isTerminalFocused(): boolean {
  const el = document.activeElement;
  return el !== null && el.closest(".xterm") !== null;
}

function injectIntoDomElement(text: string): boolean {
  const el = document.activeElement;
  if (!el || !(el instanceof HTMLElement)) return false;

  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) {
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const before = el.value.slice(0, start);
    const after = el.value.slice(end);
    el.value = before + text + after;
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

// Track last injection to insert space between consecutive chunks
let lastInjectedEndsNeedsSpace = false;

// Does this text ending need a space before the next chunk?
function needsTrailingSpace(text: string): boolean {
  return text.length > 0 && /[a-zA-Z0-9.,!?;:]$/.test(text);
}

export function injectText(text: string): void {
  let finalText = text;
  if (lastInjectedEndsNeedsSpace && text.length > 0 && /^[a-zA-Z0-9]/.test(text)) {
    finalText = " " + text;
  }
  lastInjectedEndsNeedsSpace = needsTrailingSpace(text);

  if (isMonacoFocused() && monacoInjector) {
    monacoInjector(finalText);
    return;
  }

  if (isTerminalFocused() && terminalInjector) {
    terminalInjector(finalText);
    return;
  }

  injectIntoDomElement(finalText);
}

// Exposed for tests to reset inter-chunk state between test cases
export function _resetInjectionState() {
  lastInjectedEndsNeedsSpace = false;
}
