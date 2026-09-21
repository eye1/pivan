import { useEffect, useId, useRef, useState } from "react";
import { useAppSelector } from "../../store/hooks";
import {
  configureTaskSuccessor,
  hasReadyTaskSuccessor,
  taskSuccessorSnapshot,
  type SuccessorSnapshot,
} from "../../services/taskSuccessor";
import { formatError } from "../../lib/format";
import { hasSuccessorEvidence, isSuccessorCandidate } from "../../lib/taskSuccessorVisibility";
import type { WorkspaceSummary } from "../../types";

type Props = { taskPath: string; statusText: string | null };

/** Selection identity also fences explicit configure/refresh completions. */
export function TaskSuccessorControl(props: Props) {
  const root = useAppSelector((state) => state.workspace.summary?.root);
  return <SuccessorControl key={`${root}:${props.taskPath}`} {...props} />;
}

/** Display reads never authorize continuation; only explicit operator gestures configure it. */
function SuccessorControl({ taskPath, statusText }: Props) {
  const listId = useId();
  const summary = useAppSelector((state) => state.workspace.summary);
  const [target, setTarget] = useState("");
  const [snapshot, setSnapshot] = useState<SuccessorSnapshot>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [read, setRead] = useState<{
    summary: WorkspaceSummary | null;
    refresh: number;
    done: boolean;
    ready: boolean;
    error: string;
  } | null>(null);
  const initialized = useRef(false);
  const mounted = useRef(false);
  const done = statusText === "✅ Done";
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    let stale = false;
    // Coalesce workspace watcher bursts; work in the native probe queue is skipped on invalidation.
    const timer = setTimeout(() => {
      void (async () => {
        try {
          const value = await taskSuccessorSnapshot(taskPath);
          if (stale) return;
          setSnapshot(value);
          if (!initialized.current) {
            setTarget(value.successor ?? "");
            initialized.current = true;
          }
          const candidates = summary?.epics
            .flatMap((epic) => epic.tasks)
            .filter((task) => isSuccessorCandidate(task, taskPath, summary.root))
            .map((task) => task.path);
          const ready =
            !done && !hasSuccessorEvidence(value) && candidates
              ? await hasReadyTaskSuccessor(candidates, () => stale)
              : false;
          if (!stale) setRead({ summary, refresh, done, ready, error: "" });
        } catch (error) {
          if (!stale)
            setRead({
              summary,
              refresh,
              done,
              ready: false,
              error: formatError(error, "read successor visibility"),
            });
        }
      })();
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [taskPath, summary, done, refresh]);

  const current = read?.summary === summary && read?.refresh === refresh && read?.done === done;
  const evidence = hasSuccessorEvidence(snapshot);
  const actionable = evidence || (!done && current && read?.ready);
  const loading = !current || (!summary && !done && !evidence);
  const error = current ? read?.error : "";
  const refreshHandoff = () => {
    setNotice("");
    setRefresh((value) => value + 1);
  };
  const configure = async (successor: string | null) => {
    setBusy(true);
    try {
      const result = await configureTaskSuccessor(taskPath, successor);
      if (!mounted.current) return;
      setNotice(
        result.status === "authorized"
          ? "Authorized for the next fresh Start. The worker must register before finalizing; all successor gates remain."
          : "Pending automatic continuation revoked. Existing workers are not stopped.",
      );
      setRefresh((value) => value + 1);
    } catch (error) {
      if (mounted.current) setNotice(formatError(error, "configure successor"));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };
  if (!actionable && !loading && !error) return null;
  return (
    <section className="kanban-detail-section" aria-label="Automatic successor">
      <h3>Automatic successor</h3>
      {actionable ? (
        <>
          <p>
            Off by default. Authorize exactly one next task after verified completion, in a separate
            background session. Saved gates remain in force.
          </p>
          <label className="kanban-start-override-field">
            Successor task
            <input
              className="kanban-successor-input"
              aria-label="Successor task"
              list={listId}
              value={target}
              onChange={(event) => setTarget(event.target.value)}
              disabled={busy}
              placeholder="Canonical task path"
            />
          </label>
          <datalist id={listId}>
            {summary?.epics
              .flatMap((epic) => epic.tasks)
              .filter((task) => task.path !== taskPath)
              .map((task) => (
                <option key={task.path} value={task.path}>
                  {task.id} — {task.slug}
                </option>
              ))}
          </datalist>
        </>
      ) : null}
      <div className="kanban-detail-actions">
        {actionable ? (
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={busy || !target}
            onClick={() => void configure(target)}
          >
            Authorize successor
          </button>
        ) : null}
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={busy}
          onClick={refreshHandoff}
        >
          Refresh handoff
        </button>
        {actionable ? (
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={busy || !snapshot.enabled}
            onClick={() => void configure(null)}
          >
            Revoke successor
          </button>
        ) : null}
      </div>
      <p role="status">
        {error ||
          notice ||
          (loading
            ? "Checking successor availability and retained handoff evidence…"
            : snapshot.enabled
              ? `Authorized: ${snapshot.successor}`
              : "No active successor authorization.")}
      </p>
      {snapshot.messages?.map((message, index) => (message ? <p key={index}>{message}</p> : null))}
      {snapshot.statuses?.length ? (
        <p>
          Retained outcomes: {snapshot.statuses.join(", ")}. Claimed/uncertain outcomes require
          inspection and normal Resume, not another Start.
        </p>
      ) : null}
    </section>
  );
}
