import {
  isPresentationActive,
  subscribePresentationActivity,
} from "../../../shared/rendering/presentationActivity";
import {
  sampleTimingPresentation,
  timingPresentationKey,
  type TimingPresentationInput,
} from "../domain/timingPresentation";

const TIMING_REFRESH_MS = 10_000;
type Sample = ReturnType<typeof sampleTimingPresentation>;

export function createTimingPresentationClock(input: TimingPresentationInput) {
  const views = new Map<HTMLElement, { visible: boolean; held: boolean; notify: () => void }>();
  let sample: Sample | undefined;
  let key = timingPresentationKey(input);
  let nextAt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const hasVisibleView = () => [...views.values()].some((view) => view.visible);
  const hasUnheldView = () => [...views.values()].some((view) => view.visible && !view.held);
  const cancel = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const schedule = () => {
    const phase = input.timing?.phase;
    if (
      timer !== undefined ||
      !isPresentationActive() ||
      !hasUnheldView() ||
      (!(phase && phase !== "idle") && input.timing === sample?.input.timing)
    )
      return;
    timer = setTimeout(
      () => {
        timer = undefined;
        if (isPresentationActive()) publish();
      },
      Math.max(0, nextAt - Date.now()),
    );
  };
  const publish = () => {
    cancel();
    const now = Date.now();
    if (sample?.input !== input || sample.sampledAt !== now) {
      sample = sampleTimingPresentation(input, now);
      nextAt = now + TIMING_REFRESH_MS;
      for (const view of views.values()) view.notify();
    }
    schedule();
  };
  const activityChanged = () => {
    if (isPresentationActive() && hasVisibleView()) publish();
    else cancel();
  };
  let unsubscribe: (() => void) | undefined;

  return {
    getSnapshot: () => sample,
    get size() {
      return views.size;
    },
    update(next: TimingPresentationInput) {
      const nextKey = timingPresentationKey(next);
      const boundary = nextKey !== key;
      input = next;
      key = nextKey;
      if (boundary && hasVisibleView()) publish();
      else schedule();
    },
    observe(element: HTMLElement, notify: () => void) {
      const observer =
        typeof IntersectionObserver === "undefined"
          ? null
          : new IntersectionObserver(([entry]) => {
              if (views.get(element) !== view || entry.isIntersecting === view.visible) return;
              view.visible = entry.isIntersecting;
              if (view.visible) publish();
              else if (!hasUnheldView()) cancel();
            });
      const view = { visible: observer === null, held: false, notify };
      views.set(element, view);
      unsubscribe ??= subscribePresentationActivity(activityChanged);
      observer?.observe(element);
      if (!sample || view.visible) publish();
      return () => {
        observer?.disconnect();
        views.delete(element);
        if (!views.size) {
          unsubscribe?.();
          unsubscribe = undefined;
        }
        if (!hasUnheldView()) cancel();
      };
    },
    setHeld(element: HTMLElement, held: boolean) {
      const view = views.get(element);
      if (!view || view.held === held) return;
      const wasPaused = !hasUnheldView();
      view.held = held;
      if (!hasUnheldView()) cancel();
      else if (wasPaused) {
        nextAt = Date.now() + TIMING_REFRESH_MS;
        schedule();
      }
    },
  };
}
