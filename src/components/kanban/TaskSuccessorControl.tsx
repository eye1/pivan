import { useEffect, useId, useState } from "react";
import { useAppSelector } from "../../store/hooks";
import {
  configureTaskSuccessor,
  taskSuccessorSnapshot,
  type SuccessorSnapshot,
} from "../../services/taskSuccessor";
import { formatError } from "../../lib/format";

/** Explicit operator consent; merely declaring a dependency never enables continuation. */
export function TaskSuccessorControl({ taskPath }: { taskPath: string }) {
  const listId = useId();
  const tasks = useAppSelector((state) => state.workspace.summary?.epics);
  const [target, setTarget] = useState("");
  const [snapshot, setSnapshot] = useState<SuccessorSnapshot>({});
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stale = false;
    void taskSuccessorSnapshot(taskPath)
      .then((value) => {
        if (!stale) {
          setSnapshot(value);
          setTarget(value.successor ?? "");
        }
      })
      .catch((error: unknown) => {
        if (!stale) setNotice(formatError(error, "read successor authorization"));
      });
    return () => {
      stale = true;
    };
  }, [taskPath]);
  const configure = async (successor: string | null) => {
    setBusy(true);
    try {
      const result = await configureTaskSuccessor(taskPath, successor);
      setNotice(
        result.status === "authorized"
          ? "Authorized for the next fresh Start. The worker must register before finalizing; all successor gates remain."
          : "Pending automatic continuation revoked. Existing workers are not stopped.",
      );
      setSnapshot(await taskSuccessorSnapshot(taskPath));
    } catch (error) {
      setNotice(formatError(error, "configure successor"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="kanban-detail-section">
      <h3>Automatic successor</h3>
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
        {tasks
          ?.flatMap((epic) => epic.tasks)
          .filter((task) => task.path !== taskPath)
          .map((task) => (
            <option key={task.path} value={task.path}>
              {task.id} — {task.slug}
            </option>
          ))}
      </datalist>
      <div className="kanban-detail-actions">
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={busy || !target}
          onClick={() => {
            void configure(target);
          }}
        >
          Authorize successor
        </button>
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={busy}
          onClick={() => {
            void taskSuccessorSnapshot(taskPath)
              .then((value) => {
                setSnapshot(value);
                setNotice("");
              })
              .catch((error: unknown) =>
                setNotice(formatError(error, "refresh successor outcome")),
              );
          }}
        >
          Refresh handoff
        </button>
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={busy || !snapshot.enabled}
          onClick={() => {
            void configure(null);
          }}
        >
          Revoke successor
        </button>
      </div>
      <p role="status">
        {notice ||
          (snapshot.enabled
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
