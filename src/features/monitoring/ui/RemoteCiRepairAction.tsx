import { useEffect, useRef, useState } from "react";
import {
  inspectRemoteCiRepair,
  type RemoteCiRepairHandler,
  type RemoteCiRepairInspection,
  type RemoteCiRepairResult,
} from "../../../services/remoteCiRepair";
import type { ProtectedRepairRun } from "../../../shared/monitoring";

/** Single-surface gesture state. Provider snapshots never invoke this action. */
export function RemoteCiRepairAction({
  run,
  onRepair,
}: {
  run: ProtectedRepairRun;
  onRepair: RemoteCiRepairHandler;
}) {
  const generation = useRef(0);
  const opener = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLSpanElement>(null);
  const restoreFocus = useRef(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"inspect" | "create" | null>(null);
  const [inspection, setInspection] = useState<RemoteCiRepairInspection | null>(null);
  const [epic, setEpic] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RemoteCiRepairResult | null>(null);
  useEffect(
    () => () => {
      generation.current += 1;
    },
    [],
  );
  useEffect(() => {
    if (!open && restoreFocus.current) {
      restoreFocus.current = false;
      opener.current?.focus();
    }
  }, [open]);
  // Disabled/removed initiating controls must not strand focus on document.body:
  // the shared nonmodal popover would correctly dismiss that abandoned surface.
  useEffect(() => {
    if (open && (busy !== null || result !== null)) panel.current?.focus({ preventScroll: true });
  }, [open, busy, result]);
  const cancel = () => {
    generation.current += 1;
    restoreFocus.current = true;
    setOpen(false);
    setBusy(null);
    setInspection(null);
    setError(null);
  };
  const inspect = async () => {
    const current = ++generation.current;
    setOpen(true);
    setInspection(null);
    setResult(null);
    setBusy("inspect");
    setError(null);
    try {
      const fresh = await inspectRemoteCiRepair(run);
      if (current !== generation.current) return;
      if (
        fresh.scope !== "protected-run-v2" ||
        fresh.runId !== run.runId ||
        fresh.attempt !== run.attempt ||
        fresh.headSha !== run.headSha ||
        !fresh.selection ||
        !Array.isArray(fresh.failures) ||
        (fresh.failures.length
          ? fresh.runFailure !== undefined
          : fresh.runFailure?.kind !== "no-jobs" ||
            fresh.runFailure.status !== "completed" ||
            !["failure", "timed_out", "action_required"].includes(fresh.runFailure.conclusion) ||
            fresh.runFailure.cause !== null ||
            fresh.runFailure.runUrl !==
              `https://github.com/${run.repository}/actions/runs/${run.runId}`) ||
        !Array.isArray(fresh.epics) ||
        !Array.isArray(fresh.availableEpics) ||
        fresh.epics.length > 100 ||
        new Set(fresh.epics.map((item) => item.path)).size !== fresh.epics.length ||
        fresh.epics.some((item) => !item.path || !item.label) ||
        JSON.stringify(fresh.epics) !== JSON.stringify(fresh.availableEpics) ||
        !Array.isArray(fresh.destinationDiagnostics) ||
        fresh.destinationDiagnostics.length > 100 ||
        fresh.destinationDiagnostics.some(
          (item) =>
            !item.epicPath ||
            !item.label ||
            !item.message ||
            item.message.length > 512 ||
            !["setup-required", "unavailable"].includes(item.kind) ||
            fresh.epics.some((epic) => epic.path === item.epicPath),
        )
      ) {
        throw new Error("Complete protected-run evidence unavailable; refresh Remote CI.");
      }
      setInspection(fresh);
      setEpic(fresh.epics.length === 1 ? fresh.epics[0].path : "");
    } catch (cause) {
      if (current === generation.current) setError(String(cause));
    } finally {
      if (current === generation.current) setBusy(null);
    }
  };
  const create = async () => {
    if (!inspection || !inspection.epics.some((item) => item.path === epic) || busy || result)
      return;
    const current = ++generation.current;
    setBusy("create");
    setError(null);
    try {
      const created = await onRepair(
        epic,
        inspection.selection,
        "create-and-start",
        () => current === generation.current,
      );
      if (current === generation.current) setResult(created);
    } catch (cause) {
      // Native already supplies the refusal/reconciliation action. Keep one
      // explanation instead of repeating it or claiming publication occurred.
      if (current === generation.current) setError(String(cause));
    } finally {
      if (current === generation.current) setBusy(null);
    }
  };
  return (
    <span className="remote-ci-repair-action">
      <button
        ref={opener}
        type="button"
        onClick={() => void inspect()}
        disabled={open}
        aria-expanded={open}
        aria-label={`Repair ${run.workflowName}`}
      >
        Repair
      </button>
      {open && (
        <span
          className="remote-ci-repair-picker"
          ref={panel}
          tabIndex={-1}
          role="group"
          aria-label={`Repair ${run.workflowName}`}
        >
          <strong>{run.workflowName}</strong>
          <span>
            {run.repository} · {run.branch}
          </span>
          {busy === "inspect" && <span role="status">Checking failed run…</span>}
          {inspection && !result && (
            <>
              {inspection.runFailure && (
                <span role="status">
                  Attempt {inspection.attempt} failed with no jobs. Cause unavailable. Investigate
                  the{" "}
                  <a href={inspection.runFailure.runUrl} target="_blank" rel="noreferrer">
                    run diagnostics
                  </a>{" "}
                  and exact-head workflow in the repair task.
                </span>
              )}
              <label>
                Epic:{" "}
                <select
                  aria-label={`Epic for ${run.workflowName}`}
                  value={epic}
                  disabled={busy === "create"}
                  onChange={(event) => setEpic(event.target.value)}
                >
                  <option value="">Choose an epic</option>
                  {inspection.epics.map((item) => (
                    <option key={item.path} value={item.path}>
                      {item.label}
                    </option>
                  ))}
                </select>
              </label>
              {!inspection.epics.length && !inspection.destinationDiagnostics.length && (
                <span>
                  No matching owning epic. Configure an epic for this repository and base.
                </span>
              )}
              {inspection.destinationDiagnostics.map((item) => (
                <span key={item.epicPath} role="status">
                  {item.label}: {item.message}
                </span>
              ))}
              <button
                type="button"
                data-repair-action="create-and-start"
                disabled={!inspection.epics.some((item) => item.path === epic) || busy !== null}
                onClick={() => void create()}
              >
                {busy === "create" ? "Creating repair…" : "Create and start repair"}
              </button>
            </>
          )}
          {error && <span role="alert">{error}</span>}
          {result && (
            <span role="status">
              {result.taskId ?? `Request ${result.key}`} · {result.publication.state} ·{" "}
              {result.start.state}: {result.start.message ?? result.nextAction}
            </span>
          )}
          <button
            type="button"
            data-repair-action="cancel"
            disabled={busy === "create"}
            onClick={cancel}
          >
            {result ? "Close repair" : "Cancel"}
          </button>
        </span>
      )}
    </span>
  );
}
