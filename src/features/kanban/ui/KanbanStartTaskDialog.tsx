import { useEffect, useRef, useState } from "react";
import { approveTaskChain, taskChainSnapshot, type ChainNode } from "../../../services/taskStart";
import { revokeTaskSuccessor } from "../../../services/taskSuccessor";
import { formatError } from "../../../lib/format";
import { useAppSelector } from "../../../store/hooks";
import type { TaskSummary } from "../../../types";
import type {
  KanbanStartHitlGates,
  KanbanStartSessionOverrides,
  KanbanStartNavigationOptions,
} from "../domain/startIntent";
import {
  PiSessionOverridesFieldset,
  type PiSessionOverridesFieldsetHandle,
} from "../../session-interaction/ui/PiSessionOverridesFieldset";
import { normalizeKanbanStartHitlGates } from "../model/kanbanSchedulerPolicy";

const APPROVAL_OPTIONS = [
  {
    key: "qaManualSmoke",
    label: "QA manual smoke confirmation",
    description: "Stop after validation and app smoke, before PR review.",
  },
  {
    key: "reviewPr",
    label: "Review/PR approval before merge",
    description: "Wait for CI to pass, then stop before merging the PR.",
  },
  {
    key: "deployRelease",
    label: "Deploy/release approval",
    description: "Stop before a merge that triggers deployment, or before deploying or releasing.",
  },
] as const;

export function StartTaskConfirmationDialog({
  task,
  onCancel,
  onStart,
  defaultStayInKanban = false,
  showApprovalOptions = false,
}: {
  task: TaskSummary;
  onCancel: () => void;
  onStart: (
    gates?: KanbanStartHitlGates,
    sessionOverrides?: KanbanStartSessionOverrides,
    navigation?: KanbanStartNavigationOptions,
  ) => void;
  defaultStayInKanban?: boolean;
  showApprovalOptions?: boolean;
}) {
  const [stayInKanban, setStayInKanban] = useState(defaultStayInKanban);
  const [approvalDraft, setApprovalDraft] = useState<KanbanStartHitlGates>();
  if (!showApprovalOptions && approvalDraft !== undefined) setApprovalDraft(undefined);
  const savedApprovals = normalizeKanbanStartHitlGates(task.kanban?.hitlGates);
  const selectedApprovals = approvalDraft ?? savedApprovals;
  const savedApprovalLabels = APPROVAL_OPTIONS.filter(({ key }) => savedApprovals[key]).map(
    ({ label }) => label,
  );
  const defaults = useAppSelector((state) => state.uiPrefs.aiSessionDefaults.implementation);
  const overridesRef = useRef<PiSessionOverridesFieldsetHandle>(null);
  const [chain, setChain] = useState<ChainNode[] | null>(null);
  const [approveChain, setApproveChain] = useState(true);
  const [saving, setSaving] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);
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
    if (declared) setSaving(true);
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
      onStart(
        showApprovalOptions ? approvalDraft : undefined,
        overridesRef.current?.buildOverrides(),
        {
          stayInKanban,
        },
      );
    } catch (error) {
      setChainError(formatError(error, "approve task start"));
    } finally {
      if (declared) setSaving(false);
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
          defaultModel={defaults.model}
          defaultThinking={defaults.thinking}
          legend="Optional AI session overrides"
          modelPickerTitle="Choose Kanban Start Model"
          thinkingPickerTitle="Choose Kanban Start Thinking"
        />

        {showApprovalOptions ? (
          <fieldset className="kanban-pushback-fields kanban-hitl-gates" disabled={saving}>
            <legend>Approval options</legend>
            {APPROVAL_OPTIONS.map(({ key, label, description }) => (
              <label key={key}>
                <input
                  type="checkbox"
                  aria-labelledby={`kanban-start-approval-${key}`}
                  aria-describedby={`kanban-start-approval-${key}-description`}
                  checked={selectedApprovals[key]}
                  onChange={(event) =>
                    setApprovalDraft({ ...selectedApprovals, [key]: event.target.checked })
                  }
                />
                <span id={`kanban-start-approval-${key}`}>{label}</span>
                <small id={`kanban-start-approval-${key}-description`}>{description}</small>
              </label>
            ))}
          </fieldset>
        ) : savedApprovalLabels.length ? (
          <p className="kanban-start-saved-approvals">
            <strong>Saved approvals:</strong> {savedApprovalLabels.join(" · ")}
          </p>
        ) : null}

        {chainError ? <div className="kanban-transition-error">{chainError}</div> : null}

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
