import { useEffect, useRef, useState } from "react";
import { approveTaskChain, taskChainSnapshot, type ChainNode } from "../../../services/taskStart";
import { revokeTaskSuccessor } from "../../../services/taskSuccessor";
import { formatError } from "../../../lib/format";
import type { TaskSummary } from "../../../types";
import type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "../model/kanbanScheduler";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
} from "../../session-interaction/ui/PiSessionOverridesFieldset";

export function StartTaskConfirmationDialog({
  task,
  saving: externalSaving,
  error,
  onCancel,
  onStart,
  defaultStayInKanban = false,
  defaultQaSmokeGate = false,
  defaultReviewPrGate = false,
  defaultDeployReleaseGate = false,
}: {
  task: TaskSummary;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onStart: (
    gates: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
    navigation?: KanbanStartNavigationOptions,
  ) => void;
  defaultStayInKanban?: boolean;
  /** T396 — App Settings default for QA manual smoke gate (optional, defaults to false) */
  defaultQaSmokeGate?: boolean;
  /** T396 — App Settings default for Review/PR approval gate (optional, defaults to false) */
  defaultReviewPrGate?: boolean;
  /** T147 — App Settings default for deploy/release approval gate (optional, defaults to false) */
  defaultDeployReleaseGate?: boolean;
}) {
  const [stayInKanban, setStayInKanban] = useState(defaultStayInKanban);
  const [qaManualSmoke, setQaManualSmoke] = useState(defaultQaSmokeGate);
  const [reviewPr, setReviewPr] = useState(defaultReviewPrGate);
  const [deployRelease, setDeployRelease] = useState(defaultDeployReleaseGate);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);
  const [chain, setChain] = useState<ChainNode[] | null>(null);
  const [approveChain, setApproveChain] = useState(true);
  const [preparing, setPreparing] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);
  const saving = externalSaving || preparing;
  const declared = Boolean(task.kanban?.successor);
  useEffect(() => {
    if (!declared) return;
    let stale = false;
    void taskChainSnapshot(task.path)
      .then((snapshot) => {
        if (!stale) setChain(snapshot);
      })
      .catch((error: unknown) => {
        if (!stale) setChainError(formatError(error, "resolve declared chain"));
      });
    return () => {
      stale = true;
    };
  }, [declared, task.path]);
  const start = async () => {
    if (saving) return;
    setPreparing(true);
    try {
      if (declared) {
        if (approveChain) {
          if (!chain)
            throw new Error(
              "The declared chain is not ready for approval. Review its error or start this task only.",
            );
          await approveTaskChain(chain);
        } else {
          await revokeTaskSuccessor(task.path);
        }
      }
      onStart({ qaManualSmoke, reviewPr, deployRelease }, overridesRef.current?.buildOverrides(), {
        stayInKanban,
      });
    } catch (error) {
      setChainError(formatError(error, "approve task start"));
    } finally {
      setPreparing(false);
    }
  };

  return (
    <div className="kanban-modal-backdrop" role="presentation">
      <form
        className="kanban-transition-modal kanban-start-dialog"
        aria-label="Kanban start task confirmation"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <header className="kanban-transition-header">
          <div>
            <div className="section-title no-margin">Start {task.id}</div>
            <p>
              {task.slug} · {task.statusText ?? "unknown status"} · {task.progressPercent ?? 0}%
            </p>
          </div>
        </header>

        <p className="kanban-detail-lede">
          Start one visible Pi RPC session from the canonical task files. By default no HITL gates
          are selected, so the run may complete end-to-end when policy allows. Select a gate only
          when this run must stop for operator confirmation.
        </p>

        {declared ? (
          <fieldset className="kanban-pushback-fields">
            <legend>Declared task chain</legend>
            <p>
              Approve these links once. Each successor waits for verified completion and keeps its
              own saved gates.
            </p>
            {chain ? (
              <ol>
                {chain.map((node) => (
                  <li key={node.taskPath}>{node.taskPath.split("/").pop()}</li>
                ))}
              </ol>
            ) : (
              <p>Resolving declared chain…</p>
            )}
            <label>
              <input
                type="radio"
                name="chain-start"
                checked={approveChain}
                disabled={saving}
                onChange={() => setApproveChain(true)}
              />
              Approve this chain and start
            </label>
            <label>
              <input
                type="radio"
                name="chain-start"
                checked={!approveChain}
                disabled={saving}
                onChange={() => setApproveChain(false)}
              />
              Start this task only (revoke pending continuation)
            </label>
          </fieldset>
        ) : null}

        <PiSessionOverridesFieldset
          ref={overridesRef}
          disabled={saving}
          legend="Optional AI session overrides"
          modelPickerTitle="Choose Kanban Start Model"
          thinkingPickerTitle="Choose Kanban Start Thinking"
        />

        <fieldset className="kanban-pushback-fields kanban-hitl-gates">
          <legend>Human-in-the-loop gates</legend>
          <label>
            <input
              type="checkbox"
              checked={qaManualSmoke}
              onChange={(event) => setQaManualSmoke(event.target.checked)}
            />
            <span>QA manual smoke confirmation</span>
            <small>Stop after validation and agent/app smoke, before Review/PR.</small>
          </label>
          <label>
            <input
              type="checkbox"
              checked={reviewPr}
              onChange={(event) => setReviewPr(event.target.checked)}
            />
            <span>Review/PR approval before merge</span>
            <small>Open/update PR and wait for green CI, then stop before merge.</small>
          </label>
          <label>
            <input
              type="checkbox"
              checked={deployRelease}
              onChange={(event) => setDeployRelease(event.target.checked)}
            />
            <span>Deploy/release approval</span>
            <small>Stop before a deployment-triggering merge or deploy/release action.</small>
          </label>
        </fieldset>

        {error || chainError ? (
          <div className="kanban-transition-error">{error || chainError}</div>
        ) : null}

        <div className="kanban-transition-actions modal-actions">
          <label className="kanban-start-stay-choice">
            <input
              type="checkbox"
              checked={stayInKanban}
              disabled={saving}
              onChange={(event) => setStayInKanban(event.target.checked)}
            />
            <span>Stay in Kanban</span>
          </label>
          <div className="kanban-start-action-pair">
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={onCancel}
              disabled={saving}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="secondary-button compact-button active-toggle"
              disabled={saving}
            >
              {saving ? "Starting…" : "Start task"}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
