import {
  isPresentationActive,
  subscribePresentationActivity,
} from "../../../shared/rendering/presentationActivity";

const BACKGROUND_STREAM_FLUSH_MS = 250;

export function scheduleStreamFlush(flush: () => void): () => void {
  const finish = () => {
    cancel();
    flush();
  };
  const schedule = () => {
    const active = isPresentationActive();
    if (active && typeof window.requestAnimationFrame === "function") {
      const frame = window.requestAnimationFrame(finish);
      return () => window.cancelAnimationFrame(frame);
    }
    const timer = window.setTimeout(finish, active ? 16 : BACKGROUND_STREAM_FLUSH_MS);
    return () => window.clearTimeout(timer);
  };
  let cancelPending = schedule();
  const unsubscribe = subscribePresentationActivity(() => {
    cancelPending();
    cancelPending = schedule();
  });
  const cancel = () => {
    unsubscribe();
    cancelPending();
  };
  return cancel;
}
