interface NameCallbacks {
  onRename?: (name: string) => void;
  onCommandRename?: (name: string) => Promise<void>;
  generateDefaultSessionName?: () => string;
}

export function createSessionNameInitialization(initializeName: boolean, defaultName?: string) {
  let allowed = initializeName;
  let inFlight = false;
  let fallback = defaultName?.trim() ?? "";
  let callbacks: NameCallbacks = {};
  return {
    setCallbacks(next: NameCallbacks) {
      callbacks = next;
    },
    updateDefault(name: string | undefined) {
      const next = name?.trim();
      if (next && !inFlight) fallback = next;
    },
    prepareChange() {
      allowed = true;
      inFlight = false;
      fallback = callbacks.generateDefaultSessionName?.().trim() || fallback;
    },
    confirm(name: string | null, reportError: (error: unknown) => void) {
      if (name) {
        inFlight = false;
        callbacks.onRename?.(name);
        return;
      }
      const rename = callbacks.onCommandRename;
      if (!allowed || !fallback || !rename || inFlight) return;
      inFlight = true;
      void rename(fallback).catch((error: unknown) => {
        inFlight = false;
        reportError(error);
      });
    },
  };
}
