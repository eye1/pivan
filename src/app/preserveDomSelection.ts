export function withPreservedDomSelection(action: () => void): void {
  const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  const selection = window.getSelection();
  const ranges = selection
    ? Array.from({ length: selection.rangeCount }, (_, index) =>
        selection.getRangeAt(index).cloneRange(),
      )
    : [];
  const editable =
    focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement ? focused : null;
  const start = editable?.selectionStart;
  const end = editable?.selectionEnd;
  const direction = editable?.selectionDirection;

  try {
    action();
  } finally {
    if (focused?.isConnected) {
      focused.focus({ preventScroll: true });
      if (editable && start != null && end != null)
        editable.setSelectionRange(start, end, direction ?? "none");
    }
    if (selection && ranges.every((range) => range.commonAncestorContainer.isConnected)) {
      selection.removeAllRanges();
      for (const range of ranges) selection.addRange(range);
    }
  }
}
