const listeners = new Set<() => void>();
let lastActive = false;

export function isPresentationActive(): boolean {
  return !document.hidden && document.hasFocus();
}

function onPresentationActivityChange() {
  const active = isPresentationActive();
  if (active === lastActive) return;
  lastActive = active;
  for (const listener of [...listeners]) listener();
}

export function subscribePresentationActivity(listener: () => void): () => void {
  if (listeners.size === 0) {
    lastActive = isPresentationActive();
    window.addEventListener("focus", onPresentationActivityChange);
    window.addEventListener("blur", onPresentationActivityChange);
    document.addEventListener("visibilitychange", onPresentationActivityChange);
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      window.removeEventListener("focus", onPresentationActivityChange);
      window.removeEventListener("blur", onPresentationActivityChange);
      document.removeEventListener("visibilitychange", onPresentationActivityChange);
    }
  };
}

export function startPresentationInterval(tick: () => void, intervalMs: number): () => void {
  let timer: number | undefined;
  const reconcile = () => {
    window.clearInterval(timer);
    timer = undefined;
    if (!isPresentationActive()) return;
    tick();
    timer = window.setInterval(tick, intervalMs);
  };
  const unsubscribe = subscribePresentationActivity(reconcile);
  reconcile();
  return () => {
    unsubscribe();
    window.clearInterval(timer);
  };
}

export function bindPresentationActivityToRoot(): () => void {
  const root = document.documentElement;
  const update = () => root.toggleAttribute("data-presentation-active", isPresentationActive());
  const unsubscribe = subscribePresentationActivity(update);
  update();
  return () => {
    unsubscribe();
    root.removeAttribute("data-presentation-active");
  };
}
