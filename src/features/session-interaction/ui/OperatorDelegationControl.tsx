import { useEffect, useState } from "react";
import { formatError } from "../../../lib/format";
import {
  listenPiOperatorDelegation,
  piRpcOperatorDelegation,
  type PiOperatorDelegation,
} from "../../../services/piRpc";

export function OperatorDelegationControl({ sessionId }: { sessionId: string }) {
  const [view, setView] = useState<PiOperatorDelegation | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(0);

  useEffect(() => {
    let live = true;
    let sequence = 0;
    let dispose: (() => void) | undefined;
    const refresh = async () => {
      const current = ++sequence;
      try {
        const next = await piRpcOperatorDelegation(sessionId);
        if (live && current === sequence) setView(next);
      } catch (reason) {
        if (live && current === sequence) {
          setView(null);
          setError(formatError(reason, "read Coordinator mode"));
        }
      }
    };
    void Promise.resolve()
      .then(() => listenPiOperatorDelegation(sessionId, () => void refresh()))
      .then((unlisten) => {
        if (!live) return unlisten();
        dispose = unlisten;
        void refresh();
      })
      .catch((reason: unknown) => {
        if (live) setError(formatError(reason, "watch Coordinator mode"));
      });
    return () => {
      live = false;
      dispose?.();
    };
  }, [sessionId, query]);

  async function toggle() {
    if (!view || pending) return;
    setPending(true);
    setError(null);
    try {
      await piRpcOperatorDelegation(sessionId, { ...view, enabled: !view.enabled });
    } catch (reason) {
      setError(formatError(reason, "change Coordinator mode"));
      setQuery((value) => value + 1);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {view ? (
        <button
          className="session-state-control"
          type="button"
          aria-label="Coordinator mode"
          aria-pressed={view.enabled}
          aria-disabled={pending}
          title={
            view.enabled
              ? "On: this session decides for you on tasks it created or watches. Click to turn off."
              : "Off: click to let this session decide for you on tasks it created or watches."
          }
          onClick={() => void toggle()}
        >
          Coordinator mode <span aria-hidden="true">{view.enabled ? "✓" : "○"}</span>
        </button>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
