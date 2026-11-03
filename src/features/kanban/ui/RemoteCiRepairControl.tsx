import { useRef, useState } from "react";
import type { TaskSummary } from "../../../types";
import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import {
  inspectRemoteCiRepair,
  type RemoteCiRepairHandler,
  type RemoteCiRepairInspection,
  type RemoteCiRepairResult,
  type RemoteCiRepairAction,
} from "../../../services/remoteCiRepair";

export function RemoteCiRepairControl({
  task,
  request,
  onRepair,
}: {
  task: TaskSummary;
  request: KanbanRemoteCiRequest;
  onRepair: RemoteCiRepairHandler;
}) {
  // Single-control disclosure/selection lifetime, never task/Start authority.
  const [inspection, setInspection] = useState<RemoteCiRepairInspection | null>(null);
  const [selection, setSelection] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RemoteCiRepairResult | null>(null);
  const generation = useRef(0);

  async function inspect() {
    const current = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const value = await inspectRemoteCiRepair(task.path, request.requestId);
      if (generation.current !== current) return;
      setInspection(value);
      setSelection(""); // Never guess among failed jobs, including duplicate labels.
    } catch (cause) {
      if (generation.current === current) setError(String(cause));
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }
  function cancel() {
    generation.current++;
    setInspection(null);
    setSelection("");
    setBusy(false);
    setError(null);
  }
  async function create(action: RemoteCiRepairAction) {
    const chosen = inspection?.failures.find((failure) => String(failure.jobId) === selection);
    if (!chosen || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await onRepair(task, request, chosen.selection, action));
      setInspection(null);
    } catch (cause) {
      // Transport failure is unknown, never an automatic second creation/Start.
      setError(
        `${String(cause)} Inspect the retained request/task before retrying; no fallback session was started.`,
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <div role="group" aria-label="Create owning Remote CI repair task">
      {!inspection && !result ? (
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={busy}
          onClick={() => void inspect()}
        >
          Select failed job for repair task
        </button>
      ) : null}
      {inspection ? (
        <>
          <p>
            Run {inspection.runId}, attempt {inspection.attempt}, head{" "}
            {inspection.headSha.slice(0, 12)}. Choose the exact failed job. Creation does not start
            work unless you choose Create and start.
          </p>
          <label>
            Failed job
            <select
              aria-label="Failed job"
              value={selection}
              disabled={busy}
              onChange={(event) => setSelection(event.target.value)}
            >
              <option value="">Select a failed job</option>
              {inspection.failures.map((failure) => (
                <option key={failure.jobId} value={String(failure.jobId)}>
                  {failure.name} · job {failure.jobId}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={!selection || busy}
            onClick={() => void create("create-only")}
          >
            Create repair task only
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={!selection || busy}
            onClick={() => void create("create-and-start")}
          >
            Create and start repair task
          </button>
        </>
      ) : null}
      {inspection || busy ? (
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={busy && Boolean(inspection)}
          onClick={cancel}
        >
          Cancel
        </button>
      ) : null}
      {error ? <p role="alert">{error}</p> : null}
      {result ? (
        <p role="status">
          Repair task: {result.taskId ?? result.taskPath ?? "identity pending"}. Publication:{" "}
          {result.publication.state}. Start: {result.start.state}.{" "}
          {result.start.message ?? result.nextAction}{" "}
          {result.taskPath ? <code>{result.taskPath}</code> : <code>Request: {result.key}</code>}
        </p>
      ) : null}
    </div>
  );
}
