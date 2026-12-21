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
          setError(formatError(reason, "read operator delegation"));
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
        if (live) setError(formatError(reason, "watch operator delegation"));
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
      setError(formatError(reason, "change operator delegation"));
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
          aria-label="Act as operator"
          aria-pressed={view.enabled}
          aria-disabled={pending}
          title="This session can decide for you on tasks it created or watches."
          onClick={() => void toggle()}
        >
          Act as operator <span aria-hidden="true">{view.enabled ? "✓" : "○"}</span>
        </button>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
