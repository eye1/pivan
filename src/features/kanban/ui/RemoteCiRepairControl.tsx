import { useId, useRef, useState } from "react";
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
  // Single-control disclosure lifetime, never task/Start authority.
  const [inspection, setInspection] = useState<RemoteCiRepairInspection | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RemoteCiRepairResult | null>(null);
  const generation = useRef(0);
  const [showFailures, setShowFailures] = useState(false);
  const failureListId = useId();

  async function inspect() {
    const current = ++generation.current;
    setBusy(true);
    setError(null);
    try {
      const value = await inspectRemoteCiRepair(task.path, request.requestId);
      if (generation.current !== current) return;
      if (value.scope !== "run-v1" || !value.selection || !value.failures.length) {
        throw new Error(
          "Complete whole-run evidence unavailable; refresh with a compatible app/runtime.",
        );
      }
      setShowFailures(false);
      setInspection(value);
    } catch (cause) {
      if (generation.current === current) setError(String(cause));
    } finally {
      if (generation.current === current) setBusy(false);
    }
  }
  function cancel() {
    generation.current++;
    setInspection(null);
    setBusy(false);
    setError(null);
  }
  async function create(action: RemoteCiRepairAction) {
    if (!inspection || busy) return;
    setBusy(true);
    setError(null);
    try {
      setResult(await onRepair(task, request, inspection.selection, action));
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
          Repair failed run
        </button>
      ) : null}
      {inspection ? (
        <>
          <p>
            Run {inspection.runId}, attempt {inspection.attempt}, head{" "}
            {inspection.headSha.slice(0, 12)}.
          </p>
          <button
            type="button"
            className="secondary-button compact-button"
            aria-expanded={showFailures}
            aria-controls={failureListId}
            onClick={() => setShowFailures(!showFailures)}
          >
            Whole run · {inspection.failures.length} failed{" "}
            {inspection.failures.length === 1 ? "job" : "jobs"}
          </button>
          {showFailures ? (
            <ul id={failureListId}>
              {inspection.failures.map((failure) => (
                <li key={failure.jobId}>
                  {failure.name} · job {failure.jobId} · {failure.conclusion}
                </li>
              ))}
            </ul>
          ) : null}
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={busy}
            data-repair-action="create-only"
            onClick={() => void create("create-only")}
          >
            Create repair task only
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={busy}
            data-repair-action="create-and-start"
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
          data-repair-action="cancel"
          onClick={cancel}
        >
          Cancel
        </button>
      ) : null}
      {busy ? (
        <p role="status">{inspection ? "Creating repair task…" : "Inspecting failed run…"}</p>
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
