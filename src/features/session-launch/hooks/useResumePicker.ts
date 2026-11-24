import { useEffect, useRef, useState } from "react";
import { piRpcListSessionsSnapshot } from "../../../services/piRpc";
import type { PiResumeEpicFilter, PiResumeSessionSummary } from "../../../types/piRpc";

const ALL_EPICS: PiResumeEpicFilter = { kind: "all" };

/** Dialog-local mechanics; no persisted state or live-session event subscription.
 * One admitted request + one replaceable pending closure. Cancellation is sent
 * immediately, not deferred until the native scan's promise resolves.
 */
export function useResumePicker(
  active: boolean,
  workspaceRoot?: string,
  epicFilter: PiResumeEpicFilter = ALL_EPICS,
) {
  const epicKind = epicFilter.kind;
  const epicId = epicFilter.kind === "epic" ? epicFilter.epicId : undefined;
  const viewKey = JSON.stringify([workspaceRoot, epicKind, epicId]);
  const [pageView, setPageView] = useState(viewKey);
  const [filter, setFilter] = useState("");
  const query = filter.trim().toLowerCase();
  const literalQuery = useRef("");
  const [sessions, setSessions] = useState<PiResumeSessionSummary[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cursor, setCursor] = useState<string>();
  const [nextCursor, setNextCursor] = useState<string>();
  const [previous, setPrevious] = useState<(string | undefined)[]>([]);
  const [attempt, setAttempt] = useState(0);
  const [offset, setOffset] = useState(0);
  const lifetime = useRef({
    scope: crypto.randomUUID(),
    generation: 0,
    running: false,
    pending: null as (() => Promise<void>) | null,
  });

  function supersede() {
    const state = lifetime.current;
    state.generation += 1;
    state.pending = null;
    if (!active) return;
    void piRpcListSessionsSnapshot(undefined, {
      scope: state.scope,
      generation: state.generation,
      cancel: true,
    }).catch(() => {
      // Actual requests retain/report transport failures. Late cancellation has
      // no UI publication and is not permission to reuse an unverified result.
    });
  }

  const currentCursor = pageView === viewKey ? cursor : undefined;
  const currentView = pageView === viewKey;

  useEffect(() => {
    if (!active) return;
    const state = lifetime.current;
    const generation = ++state.generation;
    let disposed = false;
    const current = () => !disposed && state.generation === generation;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- Mark this request loading before its debounce/pump runs; cancellation and generation guards still own completion.
    setLoading(true);
    setError(null);
    if (pageView !== viewKey) {
      setSessions([]);
      setCursor(undefined);
      setNextCursor(undefined);
      setPrevious([]);
      setOffset(0);
      setPageView(viewKey);
    }
    async function pump() {
      if (state.running) return;
      state.running = true;
      try {
        while (state.pending) {
          const work = state.pending;
          state.pending = null;
          await work();
        }
      } finally {
        state.running = false;
      }
    }
    const timer = window.setTimeout(
      () => {
        state.pending = async () => {
          try {
            const result = await piRpcListSessionsSnapshot(literalQuery.current || undefined, {
              scope: state.scope,
              generation,
              cursor: currentCursor,
              workspaceRoot,
              epicFilter:
                epicKind === "epic" ? { kind: "epic", epicId: epicId! } : { kind: epicKind },
            });
            if (!current()) return;
            setSessions(result.sessions);
            setNextCursor(result.nextCursor ?? undefined);
            setOffset(result.offset ?? 0);
          } catch (failure: unknown) {
            if (current()) setError(failure instanceof Error ? failure.message : String(failure));
          } finally {
            if (current()) setLoading(false);
          }
        };
        void pump();
      },
      query && !currentCursor ? 200 : 0,
    );
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      state.pending = null;
      void piRpcListSessionsSnapshot(undefined, {
        scope: state.scope,
        generation: ++state.generation,
        cancel: true,
      }).catch(() => {});
    };
  }, [active, query, currentCursor, attempt, viewKey, pageView, workspaceRoot, epicKind, epicId]);

  function refresh() {
    supersede();
    setSessions([]);
    setCursor(undefined);
    setNextCursor(undefined);
    setPrevious([]);
    setOffset(0);
    setLoading(true);
    setError(null);
    setAttempt((value) => value + 1);
  }

  return {
    filter,
    sessions: currentView ? sessions : [],
    loading: active && (!currentView || loading),
    error: currentView ? error : null,
    nextCursor: currentView ? nextCursor : undefined,
    offset: currentView ? offset : 0,
    hasPrevious: currentView && previous.length > 0,
    changeFilter(value: string) {
      literalQuery.current = value.trim();
      if (value.trim().toLowerCase() !== query) refresh();
      setFilter(value);
    },
    refresh,
    loadMore() {
      if (!currentView || !nextCursor || loading) return;
      supersede();
      if (cursor !== nextCursor) setPrevious((values) => [...values, cursor]);
      setCursor(nextCursor);
      setAttempt((value) => value + 1);
      setLoading(true);
    },
    previousPage() {
      if (!currentView || !previous.length || loading) return;
      supersede();
      setCursor(previous[previous.length - 1]);
      setPrevious((values) => values.slice(0, -1));
      setLoading(true);
    },
  };
}
