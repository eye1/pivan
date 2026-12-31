import { useCallback, useState, useSyncExternalStore } from "react";
import { useAppStore } from "../../../store/hooks";
import { selectTimingPresentationInput } from "../state/piRpcSelectors";
import { createTimingPresentationClock } from "../state/timingPresentationClock";

type Store = ReturnType<typeof useAppStore>;
type Clock = ReturnType<typeof createTimingPresentationClock>;
const sessionsByStore = new WeakMap<Store, Map<string, { clock: Clock; stop: () => void }>>();
const noop = () => {};

function observeSessionTiming(store: Store, id: string, node: HTMLElement, notify: () => void) {
  let sessions = sessionsByStore.get(store);
  if (!sessions) {
    sessions = new Map();
    sessionsByStore.set(store, sessions);
  }
  let entry = sessions.get(id);
  if (!entry) {
    let session = store.getState().piRpc.sessions[id];
    const clock = createTimingPresentationClock(
      selectTimingPresentationInput(store.getState(), id),
    );
    const stop = store.subscribe(() => {
      const state = store.getState();
      const next = state.piRpc.sessions[id];
      if (next === session) return;
      session = next;
      clock.update(selectTimingPresentationInput(state, id));
    });
    entry = { clock, stop };
    sessions.set(id, entry);
  }
  const { clock, stop } = entry;
  const detach = clock.observe(node, notify);
  return () => {
    detach();
    if (!clock.size) {
      stop();
      sessions.delete(id);
    }
  };
}

export function useTimingPresentation(id: string | null) {
  const store = useAppStore();
  const [node, element] = useState<HTMLElement | null>(null);
  const subscribe = useCallback(
    (notify: () => void) => (id && node ? observeSessionTiming(store, id, node, notify) : noop),
    [id, node, store],
  );
  const clock = useCallback(
    () => (id ? sessionsByStore.get(store)?.get(id)?.clock : undefined),
    [id, store],
  );
  const getSnapshot = useCallback(() => clock()?.getSnapshot(), [clock]);
  const sample = useSyncExternalStore(subscribe, getSnapshot);
  const onInteractionChange = useCallback(
    (held: boolean) => {
      if (node) clock()?.setHeld(node, held);
    },
    [clock, node],
  );
  return { element, sample, onInteractionChange };
}
