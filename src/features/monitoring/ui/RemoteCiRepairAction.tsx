import { useEffect, useRef, useState } from "react";
import { inspectRemoteCiRepair, type RemoteCiRepairHandler, type RemoteCiRepairInspection, type RemoteCiRepairResult } from "../../../services/remoteCiRepair";
import type { ProtectedRepairRun } from "../../../shared/monitoring";

/** Single-surface gesture state. Provider snapshots never invoke this action. */
export function RemoteCiRepairAction({ run, onRepair }: { run: ProtectedRepairRun; onRepair: RemoteCiRepairHandler }) {
  const generation = useRef(0);
  const opener = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<"inspect" | "create" | null>(null);
  const [inspection, setInspection] = useState<RemoteCiRepairInspection | null>(null);
  const [epic, setEpic] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RemoteCiRepairResult | null>(null);
  useEffect(() => () => { generation.current += 1; }, []);
  const cancel = () => {
    generation.current += 1;
    setOpen(false);
    setBusy(null);
    setInspection(null);
    setError(null);
    opener.current?.focus();
  };
  const inspect = async () => {
    const current = ++generation.current;
    setOpen(true);
    setBusy("inspect");
    setError(null);
    try {
      const fresh = await inspectRemoteCiRepair(run);
      if (current !== generation.current) return;
      if (fresh.scope !== "protected-run-v2" || !fresh.selection || !fresh.failures.length ||
          !Array.isArray(fresh.epics) || !Array.isArray(fresh.availableEpics)) {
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
    if (!inspection || !epic || busy || result) return;
    const current = ++generation.current;
    setBusy("create");
    setError(null);
    try {
      const created = await onRepair(epic, inspection.selection, "create-and-start");
      if (current === generation.current) setResult(created);
    } catch (cause) {
      if (current === generation.current) setError(`Request did not confirm: ${String(cause)} Inspect the retained task/publication before another request.`);
    } finally {
      if (current === generation.current) setBusy(null);
    }
  };
  return <span className="remote-ci-repair-action">
    <button ref={opener} type="button" onClick={() => void inspect()} disabled={open}
      aria-expanded={open} aria-label={`Repair ${run.workflowName}`}>Repair</button>
    {open && <span className="remote-ci-repair-picker" role="group" aria-label={`Repair ${run.workflowName}`}>
      <strong>{run.workflowName}</strong>
      {busy === "inspect" && <span role="status">Checking failed run…</span>}
      {inspection && !result && <>
        <label>Epic: <select aria-label={`Epic for ${run.workflowName}`} value={epic} disabled={busy === "create"}
          onChange={(event) => setEpic(event.target.value)}>
          <option value="">Choose an epic</option>
          {inspection.availableEpics.map((item) => <option key={item.path} value={item.path}>{item.label}</option>)}
        </select></label>
        {!inspection.availableEpics.length && <span>No active epic available. Configure an owning epic first.</span>}
        <button type="button" disabled={!epic || busy !== null} onClick={() => void create()}>
          {busy === "create" ? "Creating repair…" : "Create and start repair"}
        </button>
      </>}
      {error && <span role="alert">{error}</span>}
      {result && <span role="status">{result.taskId ?? `Request ${result.key}`} · {result.publication.state} · {result.start.state}: {result.start.message ?? result.nextAction}</span>}
      <button type="button" disabled={busy === "create"} onClick={cancel}>{result ? "Close repair" : "Cancel"}</button>
    </span>}
  </span>;
}
