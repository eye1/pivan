import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import type {
  RemoteCiRepairHandler,
  RemoteCiRepairInspection,
  RemoteCiRepairResult,
} from "../../../services/remoteCiRepair";
import type { ProtectedRepairRun } from "../../../shared/monitoring";
import { useModalEscapeClose } from "../../../hooks/useModalEscapeClose";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
} from "../../session-interaction/ui/PiSessionOverridesFieldset";

function NoOwnerGuidance({
  diagnostics,
}: {
  diagnostics: RemoteCiRepairInspection["destinationDiagnostics"];
}) {
  if (!diagnostics.length)
    return <span>No matching owning epic. Configure an epic for this repository and base.</span>;
  return (
    <div className="remote-ci-repair-reasons">
      <span>
        No epic is verified to own this repair, so it cannot start. Fix a listed reason, then reopen
        Repair.
      </span>
      <details>
        <summary>Why no epic is verified ({diagnostics.length})</summary>
        <ul>
          {diagnostics.map((item) => (
            <li key={item.epicPath}>
              {item.label}: {item.message}
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

export function RemoteCiRepairDialog({
  run,
  pendingInspection,
  onRepair,
  onClose,
}: {
  run: ProtectedRepairRun;
  pendingInspection: Promise<RemoteCiRepairInspection>;
  onRepair: RemoteCiRepairHandler;
  onClose: () => void;
}) {
  const generation = useRef(0);
  const submitting = useRef(false);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const panel = useRef<HTMLElement>(null);
  const titleId = useId();
  const [busy, setBusy] = useState<"inspect" | "create" | null>("inspect");
  const [inspection, setInspection] = useState<RemoteCiRepairInspection | null>(null);
  const [epic, setEpic] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RemoteCiRepairResult | null>(null);
  const cancel = () => {
    if (submitting.current) return;
    generation.current += 1;
    onClose();
  };
  useModalEscapeClose(cancel, !pickerOpen && busy !== "create");
  useLayoutEffect(() => {
    const current = ++generation.current;
    const inspect = async () => {
      try {
        const fresh = await pendingInspection;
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
    void inspect();
    return () => {
      generation.current += 1;
    };
  }, [pendingInspection, run]);
  useLayoutEffect(() => {
    const containFocus = (event: FocusEvent) => {
      if (event.target instanceof Node && !panel.current?.contains(event.target))
        panel.current?.focus({ preventScroll: true });
    };
    document.addEventListener("focusin", containFocus);
    return () => document.removeEventListener("focusin", containFocus);
  }, []);
  useLayoutEffect(() => {
    if (!pickerOpen && (busy || result || !panel.current?.contains(document.activeElement)))
      panel.current?.focus({ preventScroll: true });
  }, [busy, result, pickerOpen]);
  const keepTabInside = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Tab") return;
    const card = event.currentTarget;
    const activeDialog = card.querySelector('[aria-modal="true"]') ?? card;
    const controls = Array.from(
      activeDialog.querySelectorAll<HTMLElement>(
        "button:not(:disabled), select:not(:disabled), input:not(:disabled), a[href], summary",
      ),
    ).filter((control) => control.tabIndex >= 0);
    const current = controls.indexOf(document.activeElement as HTMLElement);
    if (current < 0 || current === (event.shiftKey ? 0 : controls.length - 1)) {
      event.preventDefault();
      (event.shiftKey ? controls.at(-1) : controls[0])?.focus();
    }
  };
  const create = async () => {
    if (
      !inspection ||
      !inspection.epics.some((item) => item.path === epic) ||
      busy ||
      result ||
      submitting.current
    )
      return;
    submitting.current = true;
    const current = ++generation.current;
    const overrides = overridesRef.current?.buildOverrides();
    setBusy("create");
    setError(null);
    try {
      const created = await onRepair(
        epic,
        inspection.selection,
        "create-and-start",
        () => current === generation.current,
        overrides,
      );
      if (current === generation.current) {
        // A confirmed Start closes the dialog silently; other outcomes stay visible.
        if (created.start.state === "confirmed") onClose();
        else setResult(created);
      }
    } catch (cause) {
      if (current === generation.current) setError(String(cause));
    } finally {
      submitting.current = false;
      if (current === generation.current) setBusy(null);
    }
  };
  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <section
        className="modal-card remote-ci-repair-dialog"
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepTabInside}
      >
        <header>
          <h2 id={titleId} className="modal-title">
            Repair {run.workflowName}
          </h2>
          <p className="modal-help-text">
            {run.repository} · {run.branch}
          </p>
        </header>
        <div className="remote-ci-repair-body">
          {busy === "inspect" && <span role="status">Checking failed run…</span>}
          {inspection && !result && (
            <>
              {inspection.runFailure && (
                <span role="status" aria-label="Failed run diagnosis">
                  Attempt {inspection.attempt} failed with no jobs. Cause unavailable. Investigate
                  the{" "}
                  <a href={inspection.runFailure.runUrl} target="_blank" rel="noreferrer">
                    run diagnostics
                  </a>{" "}
                  and exact-head workflow in the repair task.
                </span>
              )}
              <label className="remote-ci-repair-epic">
                Epic
                <select
                  className="modal-input"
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
              {!inspection.epics.length && (
                <NoOwnerGuidance diagnostics={inspection.destinationDiagnostics} />
              )}
              <PiSessionOverridesFieldset
                ref={overridesRef}
                disabled={busy === "create"}
                legend="Repair worker"
                modelPickerTitle="Choose repair model"
                thinkingPickerTitle="Choose repair thinking"
                onPickerOpenChange={setPickerOpen}
              />
            </>
          )}
          {error && <span role="alert">{error}</span>}
          {result && (
            <span role="status" aria-label="Repair outcome">
              {result.taskId ?? `Request ${result.key}`} · {result.publication.state} ·{" "}
              {result.start.state}: {result.start.message ?? result.nextAction}
            </span>
          )}
        </div>
        <div className="modal-actions">
          <button
            type="button"
            className="secondary-button"
            data-repair-action="cancel"
            disabled={busy === "create"}
            onClick={cancel}
          >
            {result ? "Close" : "Cancel"}
          </button>
          {inspection && !result && (
            <button
              type="button"
              className="primary-button"
              data-repair-action="create-and-start"
              disabled={!inspection.epics.some((item) => item.path === epic) || busy !== null}
              onClick={() => void create()}
            >
              {busy === "create" ? "Creating repair…" : "Create and start repair"}
            </button>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}
