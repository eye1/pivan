import type { AvailableModel } from "../../../types/piRpc";

type ModelPickerSnapshot = {
  open: boolean;
  models: AvailableModel[];
  loading: boolean;
  cached: boolean;
  warning: string | null;
};

export function createSessionModelPicker(ports: {
  read(reload: boolean, signal: AbortSignal): Promise<AvailableModel[]>;
  revision(): number;
  refreshAll(): void;
}) {
  const listeners = new Set<() => void>();
  let snapshot: ModelPickerSnapshot = {
    open: false,
    models: [],
    loading: false,
    cached: false,
    warning: null,
  };
  let pending: AbortController | null = null;
  let requestedRevision = 0;
  let reopenRevision = 0;
  let loaded = false;

  function publish(change: Partial<ModelPickerSnapshot>) {
    snapshot = { ...snapshot, ...change };
    for (const listener of listeners) listener();
  }

  async function load(reload: boolean, revision: number) {
    if (pending) return;
    const request = new AbortController();
    pending = request;
    requestedRevision = revision;
    publish({ loading: true, cached: snapshot.models.length > 0 });
    try {
      const models = await ports.read(reload, request.signal);
      if (request.signal.aborted) return;
      loaded = true;
      publish({ models, cached: false, warning: null });
    } catch {
      if (!request.signal.aborted) {
        publish({
          warning: reload ? "Could not refresh model choices." : "Could not load model choices.",
        });
      }
    } finally {
      if (pending === request) {
        pending = null;
        if (snapshot.open && reopenRevision > requestedRevision) {
          void load(true, reopenRevision);
        } else {
          publish({ loading: false });
        }
      }
    }
  }

  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    open() {
      publish({ open: true });
      const revision = ports.revision();
      if (requestedRevision < revision) {
        if (pending) reopenRevision = revision;
        else void load(true, revision);
      } else if (!loaded && !snapshot.warning) {
        void load(false, revision);
      }
    },
    close() {
      publish({ open: false });
    },
    refresh() {
      if (pending) return;
      ports.refreshAll();
      void load(true, ports.revision());
    },
    acceptSnapshot(models: AvailableModel[]) {
      if (!pending) {
        loaded = true;
        publish({ models, cached: false });
      }
    },
    dispose() {
      pending?.abort();
      pending = null;
      publish({ open: false, loading: false });
    },
  };
}
