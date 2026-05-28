export interface DictationSpacingState {
  lastInjectedEndsNeedsSpace: boolean;
}

export function createDictationSpacingState(): DictationSpacingState {
  return { lastInjectedEndsNeedsSpace: false };
}

function needsTrailingSpace(text: string): boolean {
  return text.length > 0 && /[a-zA-Z0-9.,!?;:]$/.test(text);
}

export function prepareDictationText(
  text: string,
  state: DictationSpacingState,
): { text: string; state: DictationSpacingState } {
  const shouldPrefixSpace =
    state.lastInjectedEndsNeedsSpace && text.length > 0 && /^[a-zA-Z0-9]/.test(text);
  return {
    text: shouldPrefixSpace ? ` ${text}` : text,
    state: { lastInjectedEndsNeedsSpace: needsTrailingSpace(text) },
  };
}
