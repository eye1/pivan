import { useEffect, useState } from "react";
import { formatError } from "../../../lib/format";
import { listenPiDutySession, piRpcDutySession, type PiDutySession } from "../../../services/piRpc";
import { listenDutyChanged } from "../../../services/duty";

export function DutySessionState({ sessionId }: { sessionId: string }) {
  const [duty, setDuty] = useState<PiDutySession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState(0);
  const onDuty = duty !== null;

  useEffect(() => {
    if (!onDuty) return;
    let live = true;
    let dispose: (() => void) | undefined;
    void listenDutyChanged(() => setQuery((value) => value + 1))
      .then((unlisten) => {
        if (live) dispose = unlisten;
        else unlisten();
      })
      .catch((reason: unknown) => {
        if (live) setError(formatError(reason, "watch Duty"));
      });
    return () => {
      live = false;
      dispose?.();
    };
  }, [onDuty]);

  useEffect(() => {
    let live = true;
    let sequence = 0;
    let dispose: (() => void) | undefined;
    const refresh = async () => {
      const current = ++sequence;
      try {
        const next = await piRpcDutySession(sessionId);
        if (live && current === sequence) setDuty(next);
      } catch (reason) {
        if (live && current === sequence) {
          setDuty(null);
          setError(formatError(reason, "read Duty"));
        }
      }
    };
    void Promise.resolve()
      .then(() => listenPiDutySession(sessionId, () => void refresh()))
      .then((unlisten) => {
        if (!live) return unlisten();
        dispose = unlisten;
        void refresh();
      })
      .catch((reason: unknown) => {
        if (live) setError(formatError(reason, "watch Duty"));
      });
    return () => {
      live = false;
      dispose?.();
    };
  }, [sessionId, query]);

  const ended = duty?.stopped ? "Duty stopped" : duty?.on === false ? "Duty off" : null;

  return (
    <>
      {ended ? (
        <span className="session-state-note" role="status">
          {ended}
        </span>
      ) : null}
      {error ? <span role="alert">{error}</span> : null}
    </>
  );
}
