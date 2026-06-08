import { useEffect, useMemo, useState, type ReactNode } from "react";
import type { MultiRepoGitStatus, TaskSummary, WorkspaceSummary } from "../types";
import {
  deriveKanbanCards,
  getKanbanGuardrailStatus,
  getKanbanLaneTitle,
  groupKanbanCardsByLane,
  KANBAN_LANES,
  type KanbanCard,
  kanbanGuardrailStatusLabel,
  type KanbanLaneId,
} from "../lib/kanbanBoard";
import { EmptyState, TaskStatusBadge } from "../sharedComponents";
import type { KanbanGuardrail, KanbanGuardrailStatus } from "../types";
import {
  KANBAN_GUARDRAIL_STATUSES,
  validateKanbanGuardrailUpdateRequest,
  type KanbanGuardrailUpdateRequest,
} from "../lib/kanbanGuardrails";
import { buildKanbanAutonomyPolicy } from "../lib/kanbanAutonomy";
import { buildKanbanBranchPrSnapshot } from "../lib/kanbanBranchPr";
import {
  deriveKanbanSessionTraceability,
  deriveSingleCardDispatcherEligibility,
  formatSchedulerRunState,
  type KanbanSchedulerRunState,
} from "../lib/kanbanScheduler";
import { deriveStartWorkflowEligibility } from "../lib/kanbanWorkflow";
import {
  KANBAN_TRANSITION_LANES,
  KANBAN_TRANSITION_SUBSTATES,
  isReturnKanbanTransition,
  validateKanbanTransitionRequest,
  type KanbanPushbackInput,
  type KanbanTransitionLane,
  type KanbanTransitionRequest,
  type KanbanTransitionSubstate,
} from "../lib/kanbanTransition";

const STATUS_OPTIONS = [
  { id: "todo", label: "Todo" },
  { id: "active", label: "Active" },
  { id: "done", label: "Done" },
  { id: "blocked", label: "Blocked" },
  { id: "running", label: "Running" },
  { id: "needsOperator", label: "Needs operator" },
  { id: "highRisk", label: "High risk" },
  { id: "qaFailed", label: "QA failed" },
  { id: "prReady", label: "PR ready" },
] as const;

type StatusFilter = (typeof STATUS_OPTIONS)[number]["id"];

const KANBAN_FILTER_PREF_KEY = "repohub-gui.kanban-filters";

interface KanbanFilterPrefs {
  selectedEpicIds: string[];
  selectedLaneIds: KanbanLaneId[];
  selectedStatuses: StatusFilter[];
  filtersCollapsed: boolean;
  epicFilterTouched: boolean;
}

type ApplyTransitionHandler = (
  task: TaskSummary,
  request: KanbanTransitionRequest,
) => Promise<void>;

type ApplyGuardrailHandler = (
  task: TaskSummary,
  request: KanbanGuardrailUpdateRequest,
) => Promise<void>;

type StartDispatcherHandler = (task: TaskSummary) => Promise<void>;

type ResumeDispatcherHandler = (task: TaskSummary) => Promise<void>;

type RecordDispatcherOutcomeHandler = (
  task: TaskSummary,
  runState: KanbanSchedulerRunState,
  outcome: string,
) => Promise<void>;

type KanbanTransitionDraft = Partial<KanbanTransitionRequest> & {
  pushback?: Partial<KanbanPushbackInput>;
};

function normalizeSearch(value: string) {
  return value.trim().toLowerCase();
}

function toggleValue<T>(values: T[], value: T) {
  return values.includes(value)
    ? values.filter((candidate) => candidate !== value)
    : [...values, value];
}

const ALL_STATUS_IDS = STATUS_OPTIONS.map((option) => option.id);
const ALL_LANE_IDS = KANBAN_LANES.map((lane) => lane.id);

function allEpicIds(workspace: WorkspaceSummary | null) {
  return workspace?.epics.map((epic) => epic.id) ?? [];
}

function loadKanbanFilterPrefs(): Partial<KanbanFilterPrefs> {
  try {
    const raw = localStorage.getItem(KANBAN_FILTER_PREF_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<KanbanFilterPrefs>;
  } catch {
    return {};
  }
}

function persistKanbanFilterPrefs(prefs: KanbanFilterPrefs) {
  try {
    localStorage.setItem(KANBAN_FILTER_PREF_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures; filters still work for the current session.
  }
}

function cardMatchesSearch(card: KanbanCard, query: string) {
  if (!query) return true;
  const haystack = [
    card.epicId,
    card.epicSlug,
    card.task.id,
    card.task.slug,
    card.task.statusText ?? "",
    card.task.progressText ?? "",
    getKanbanLaneTitle(card.laneId),
    card.metadata?.modeType ?? "",
    card.metadata?.autonomyLevel ?? "",
    card.metadata?.substate ?? "",
    card.metadata?.featureBranch ?? "",
    card.metadata?.pr ?? "",
    card.summary,
    card.tooltip,
    card.metadata?.handoffNextAction ?? "",
    card.metadata?.scheduler?.runState ?? "",
    card.metadata?.scheduler?.runId ?? "",
    card.metadata?.scheduler?.lastOutcome ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(query);
}

function cardMatchesStatus(card: KanbanCard, statuses: StatusFilter[]) {
  if (statuses.length === 0) return false;
  return statuses.some((status) => {
    if (status === "blocked") return card.overlays.blocked;
    if (status === "running") return card.overlays.running;
    if (status === "needsOperator") return card.overlays.needsOperator;
    if (status === "highRisk") return card.overlays.highRisk;
    if (status === "qaFailed") return card.overlays.qaFailed;
    if (status === "prReady") return card.overlays.prReady;
    return card.status === status;
  });
}

function metadataText(value: string | number | null | undefined, fallback = "—") {
  if (value === null || value === undefined || value === "") return fallback;
  return String(value);
}

function currentLaneLabel(card: KanbanCard): string {
  return getKanbanLaneTitle(card.laneId);
}

function nextLaneSuggestion(card: KanbanCard): KanbanTransitionLane {
  const currentIndex = KANBAN_LANES.findIndex((lane) => lane.id === card.laneId);
  const nextLane = KANBAN_LANES[Math.min(currentIndex + 1, KANBAN_LANES.length - 1)];
  return nextLane.title as KanbanTransitionLane;
}

function emptyPushback(): KanbanPushbackInput {
  return {
    failedCheck: "",
    observed: "",
    expected: "",
    repro: "",
    evidence: "",
    returnCriteria: "",
  };
}

function KanbanTransitionModal({
  card,
  initialDraft,
  saving,
  error,
  onCancel,
  onSubmit,
}: {
  card: KanbanCard;
  initialDraft?: KanbanTransitionDraft;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (request: KanbanTransitionRequest) => void;
}) {
  const previousLane = currentLaneLabel(card);
  const initialTargetLane = initialDraft?.targetLane ?? nextLaneSuggestion(card);
  const [targetLane, setTargetLane] = useState<KanbanTransitionLane>(initialTargetLane);
  const [substate, setSubstate] = useState<KanbanTransitionSubstate>(
    initialDraft?.substate ?? "Ready",
  );
  const [reason, setReason] = useState(
    () => initialDraft?.reason ?? `Move ${previousLane} to ${initialTargetLane}.`,
  );
  const [nextAction, setNextAction] = useState(initialDraft?.nextAction ?? card.nextAction);
  const [resumePrompt, setResumePrompt] = useState(
    initialDraft?.resumePrompt ?? card.metadata?.handoffResumePrompt ?? "",
  );
  const [evidence, setEvidence] = useState(
    initialDraft?.evidence ?? card.metadata?.handoffEvidence ?? "",
  );
  const [pushback, setPushback] = useState<KanbanPushbackInput>(() => ({
    ...emptyPushback(),
    ...initialDraft?.pushback,
  }));

  const isReturn = isReturnKanbanTransition(previousLane, targetLane);
  const request: KanbanTransitionRequest = {
    targetLane,
    substate,
    reason,
    nextAction,
    resumePrompt,
    evidence,
    pushback: isReturn ? pushback : undefined,
  };
  const validationErrors = validateKanbanTransitionRequest(previousLane, request);

  function updatePushback(key: keyof KanbanPushbackInput, value: string) {
    setPushback((current) => ({ ...current, [key]: value }));
  }

  return (
    <div className="kanban-modal-backdrop" role="presentation">
      <form
        className="kanban-transition-modal"
        aria-label="Kanban transition form"
        onSubmit={(event) => {
          event.preventDefault();
          if (validationErrors.length > 0 || saving) return;
          onSubmit(request);
        }}
      >
        <header className="kanban-transition-header">
          <div>
            <div className="section-title no-margin">Transition {card.task.id}</div>
            <p>
              {card.task.slug} · {previousLane} → {targetLane}
            </p>
          </div>
          <button type="button" className="secondary-button compact-button" onClick={onCancel}>
            Cancel
          </button>
        </header>

        <div className="kanban-transition-grid">
          <label>
            <span>Target lane</span>
            <select
              value={targetLane}
              onChange={(event) => setTargetLane(event.target.value as KanbanTransitionLane)}
            >
              {KANBAN_TRANSITION_LANES.map((lane) => (
                <option key={lane} value={lane}>
                  {lane}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Substate</span>
            <select
              value={substate}
              onChange={(event) => setSubstate(event.target.value as KanbanTransitionSubstate)}
            >
              {KANBAN_TRANSITION_SUBSTATES.map((state) => (
                <option key={state} value={state}>
                  {state}
                </option>
              ))}
            </select>
          </label>
        </div>

        <label className="kanban-transition-field">
          <span>Transition reason</span>
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <label className="kanban-transition-field">
          <span>Next action</span>
          <textarea value={nextAction} onChange={(event) => setNextAction(event.target.value)} />
        </label>
        <label className="kanban-transition-field">
          <span>Resume prompt</span>
          <textarea
            value={resumePrompt}
            onChange={(event) => setResumePrompt(event.target.value)}
          />
        </label>
        <label className="kanban-transition-field">
          <span>Evidence</span>
          <textarea value={evidence} onChange={(event) => setEvidence(event.target.value)} />
        </label>

        {isReturn ? (
          <fieldset className="kanban-pushback-fields">
            <legend>Structured pushback</legend>
            <label>
              <span>Failed check</span>
              <input
                value={pushback.failedCheck}
                onChange={(event) => updatePushback("failedCheck", event.target.value)}
              />
            </label>
            <label>
              <span>Observed</span>
              <textarea
                value={pushback.observed}
                onChange={(event) => updatePushback("observed", event.target.value)}
              />
            </label>
            <label>
              <span>Expected</span>
              <textarea
                value={pushback.expected}
                onChange={(event) => updatePushback("expected", event.target.value)}
              />
            </label>
            <label>
              <span>Repro</span>
              <textarea
                value={pushback.repro}
                onChange={(event) => updatePushback("repro", event.target.value)}
              />
            </label>
            <label>
              <span>Evidence</span>
              <textarea
                value={pushback.evidence}
                onChange={(event) => updatePushback("evidence", event.target.value)}
              />
            </label>
            <label>
              <span>Return criteria</span>
              <textarea
                value={pushback.returnCriteria}
                onChange={(event) => updatePushback("returnCriteria", event.target.value)}
              />
            </label>
          </fieldset>
        ) : null}

        {error ? <div className="kanban-transition-error">{error}</div> : null}
        {validationErrors.length > 0 ? (
          <ul className="kanban-transition-validation">
            {validationErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}

        <div className="kanban-transition-actions">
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
            disabled={saving || validationErrors.length > 0}
          >
            {saving ? "Writing…" : "Write transition"}
          </button>
        </div>
      </form>
    </div>
  );
}

function KanbanGuardrailModal({
  card,
  initialGuardrail,
  saving,
  error,
  onCancel,
  onSubmit,
}: {
  card: KanbanCard;
  initialGuardrail?: KanbanGuardrail;
  saving: boolean;
  error: string | null;
  onCancel: () => void;
  onSubmit: (request: KanbanGuardrailUpdateRequest) => void;
}) {
  const [label, setLabel] = useState(initialGuardrail?.label ?? "");
  const [status, setStatus] = useState<KanbanGuardrailStatus>(
    initialGuardrail ? getKanbanGuardrailStatus(initialGuardrail) : "not-started",
  );
  const [group, setGroup] = useState(initialGuardrail?.group ?? "");
  const [evidence, setEvidence] = useState(initialGuardrail?.evidence ?? "");
  const [reason, setReason] = useState(initialGuardrail?.reason ?? "");
  const [command, setCommand] = useState(initialGuardrail?.command ?? "");
  const request: KanbanGuardrailUpdateRequest = {
    label,
    status,
    group,
    evidence,
    reason,
    command,
  };
  const validationErrors = validateKanbanGuardrailUpdateRequest(request);

  return (
    <div className="kanban-modal-backdrop" role="presentation">
      <form
        className="kanban-transition-modal"
        aria-label="Kanban guardrail form"
        onSubmit={(event) => {
          event.preventDefault();
          if (validationErrors.length > 0 || saving) return;
          onSubmit(request);
        }}
      >
        <header className="kanban-transition-header">
          <div>
            <div className="section-title no-margin">Record guardrail for {card.task.id}</div>
            <p>{card.task.slug}</p>
          </div>
          <button type="button" className="secondary-button compact-button" onClick={onCancel}>
            Cancel
          </button>
        </header>

        <label className="kanban-transition-field">
          <span>Guardrail label</span>
          <input value={label} onChange={(event) => setLabel(event.target.value)} />
        </label>
        <div className="kanban-transition-grid">
          <label>
            <span>State</span>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value as KanbanGuardrailStatus)}
            >
              {KANBAN_GUARDRAIL_STATUSES.map((candidate) => (
                <option key={candidate} value={candidate}>
                  {kanbanGuardrailStatusLabel(candidate)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Group</span>
            <input value={group} onChange={(event) => setGroup(event.target.value)} />
          </label>
        </div>
        <label className="kanban-transition-field">
          <span>Evidence</span>
          <textarea value={evidence} onChange={(event) => setEvidence(event.target.value)} />
        </label>
        <label className="kanban-transition-field">
          <span>Reason / notes</span>
          <textarea value={reason} onChange={(event) => setReason(event.target.value)} />
        </label>
        <label className="kanban-transition-field">
          <span>Command</span>
          <textarea value={command} onChange={(event) => setCommand(event.target.value)} />
        </label>

        {error ? <div className="kanban-transition-error">{error}</div> : null}
        {validationErrors.length > 0 ? (
          <ul className="kanban-transition-validation">
            {validationErrors.map((message) => (
              <li key={message}>{message}</li>
            ))}
          </ul>
        ) : null}

        <div className="kanban-transition-actions">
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
            disabled={saving || validationErrors.length > 0}
          >
            {saving ? "Writing…" : "Write guardrail"}
          </button>
        </div>
      </form>
    </div>
  );
}

function KanbanBadge({ children, tone = "neutral" }: { children: ReactNode; tone?: string }) {
  return <span className={`kanban-badge ${tone}`}>{children}</span>;
}

function KanbanFilterToggle({
  label,
  ariaLabel = label,
  checked,
  onChange,
}: {
  label: string;
  ariaLabel?: string;
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <label className="kanban-filter-toggle" data-state={checked ? "on" : "off"}>
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={ariaLabel} />
      <span aria-hidden="true" className="kanban-filter-state">
        {checked ? "✓" : "–"}
      </span>
      <span>{label}</span>
    </label>
  );
}

function CardSignalBadges({
  card,
  liveCockpitSessionIds = [],
}: {
  card: KanbanCard;
  liveCockpitSessionIds?: number[];
}) {
  const traceability = deriveKanbanSessionTraceability(card.task, liveCockpitSessionIds);
  return (
    <>
      {card.overlays.blocked ? <KanbanBadge tone="danger">blocked</KanbanBadge> : null}
      {card.overlays.qaFailed ? <KanbanBadge tone="danger">QA failed</KanbanBadge> : null}
      {card.overlays.prReady ? <KanbanBadge tone="success">PR ready</KanbanBadge> : null}
      {traceability.resumeAvailable ? (
        <KanbanBadge tone="warning">resume available</KanbanBadge>
      ) : null}
      {card.metadata?.warnings.length ? (
        <KanbanBadge tone="danger">metadata warning</KanbanBadge>
      ) : null}
    </>
  );
}

function KanbanCardView({
  card,
  selected,
  onShowDetails,
  onStartDispatcher,
  liveCockpitSessionIds,
}: {
  card: KanbanCard;
  selected: boolean;
  onShowDetails: (card: KanbanCard) => void;
  onStartDispatcher?: (task: TaskSummary) => void;
  liveCockpitSessionIds?: number[];
}) {
  const task = card.task;
  const metadata = card.metadata;
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const canStartTask = Boolean(
    onStartDispatcher &&
    ((!metadata && workflowEligibility.eligible) ||
      (metadata?.modeType === "Dispatcher-managed" && dispatcherEligibility.eligible)),
  );
  const stateClasses = [
    selected ? "selected" : "",
    "compact",
    card.overlays.blocked ? "is-blocked" : "",
    card.overlays.qaFailed ? "is-qa-failed" : "",
    card.overlays.highRisk ? "is-high-risk" : "",
    card.overlays.prReady ? "is-pr-ready" : "",
    card.overlays.running ? "is-running" : "",
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <article className={`kanban-card ${stateClasses}`} data-testid="kanban-card">
      <button
        className="kanban-card-main"
        type="button"
        title={card.tooltip}
        onClick={() => onShowDetails(card)}
      >
        <span className="kanban-card-title-row">
          <span className="kanban-card-task-id">{task.id}</span>
          <span className="kanban-card-title">{task.slug}</span>
          {card.overlays.locked ? (
            <span
              className="task-lock-indicator"
              title={`Locked by ${task.lock?.owner ?? "unknown"}`}
              aria-label="Locked task"
            >
              🔒
            </span>
          ) : null}
        </span>
        <span className="kanban-card-state-grid">
          <span>
            <span className="kanban-field-label">Lane</span>
            <strong>{currentLaneLabel(card)}</strong>
          </span>
          <span>
            <span className="kanban-field-label">Task status</span>
            <TaskStatusBadge task={task} />
          </span>
        </span>
        <span className="kanban-card-summary">{card.summary}</span>
        {card.showNextAction ? (
          <span className="kanban-card-next-action">Next: {card.nextAction}</span>
        ) : null}
      </button>

      <div className="kanban-card-overlays" aria-label="Card overlays">
        <CardSignalBadges card={card} liveCockpitSessionIds={liveCockpitSessionIds} />
      </div>

      <div className="kanban-card-actions">
        <button
          type="button"
          className="secondary-button compact-button active-toggle"
          onClick={() => onShowDetails(card)}
        >
          Details
        </button>
        {canStartTask ? (
          <button
            type="button"
            className="secondary-button compact-button"
            title="Start one Pi session that tries to complete this task from canonical task files"
            onClick={() => onStartDispatcher?.(task)}
          >
            Start task
          </button>
        ) : null}
      </div>
    </article>
  );
}

function KanbanDetailRail({
  card,
  onClose,
  onOpenTask,
  onOpenArtifact,
  onShowTransition,
  onShowGuardrail,
  onShowGuardrailPushback,
  onStartDispatcher,
  onResumeDispatcher,
  onRecordDispatcherOutcome,
  dispatcherSaving,
  dispatcherError,
  allReposGitStatus,
  liveCockpitSessionIds,
}: {
  card: KanbanCard;
  onClose: () => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onShowTransition: (card: KanbanCard) => void;
  onShowGuardrail: (card: KanbanCard, guardrail?: KanbanGuardrail) => void;
  onShowGuardrailPushback: (card: KanbanCard, guardrail: KanbanGuardrail) => void;
  onStartDispatcher?: StartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  onRecordDispatcherOutcome?: RecordDispatcherOutcomeHandler;
  dispatcherSaving: boolean;
  dispatcherError: string | null;
  allReposGitStatus?: MultiRepoGitStatus | null;
  liveCockpitSessionIds?: number[];
}) {
  const task = card.task;
  const metadata = card.metadata;
  const branchPr = buildKanbanBranchPrSnapshot(metadata, allReposGitStatus);
  const autonomy = buildKanbanAutonomyPolicy({
    metadata,
    laneId: card.laneId,
    branchPr,
  });
  const workflowEligibility = deriveStartWorkflowEligibility(task);
  const dispatcherEligibility = deriveSingleCardDispatcherEligibility(task);
  const scheduler = metadata?.scheduler ?? null;
  const schedulerState = formatSchedulerRunState(scheduler?.runState);
  const schedulerIsActive = ["preflight", "starting", "running", "handoff-writing"].includes(
    schedulerState,
  );
  const traceability = deriveKanbanSessionTraceability(task, liveCockpitSessionIds ?? []);
  const canResumeTask = Boolean(
    onResumeDispatcher && !dispatcherSaving && traceability.resumeAvailable,
  );
  const canStartTask = Boolean(
    onStartDispatcher &&
    !dispatcherSaving &&
    ((!metadata && workflowEligibility.eligible) ||
      (metadata?.modeType === "Dispatcher-managed" && dispatcherEligibility.eligible)),
  );
  const nextActionText = metadata?.handoffNextAction ?? card.nextAction;
  const whatsLeftText = task.whatsLeftText ?? "Open the checklist for the current phase list.";
  const evidenceText =
    metadata?.handoffEvidence ?? scheduler?.lastOutcome ?? "No explicit evidence recorded yet.";
  const blockerItems = [
    ...(!metadata ? workflowEligibility.reasons : []),
    ...(metadata?.modeType === "Dispatcher-managed" ? dispatcherEligibility.reasons : []),
    ...autonomy.gates,
    ...(metadata?.warnings ?? []),
  ];

  function recordDispatcherOutcome(runState: KanbanSchedulerRunState, label: string) {
    if (!onRecordDispatcherOutcome || dispatcherSaving) return;
    const outcome = window.prompt(
      `Record dispatcher ${label} outcome`,
      scheduler?.lastOutcome ?? "",
    );
    if (outcome === null) return;
    void onRecordDispatcherOutcome(task, runState, outcome);
  }

  return (
    <aside className="kanban-detail-rail" aria-label="Kanban task detail">
      <header className="kanban-detail-header">
        <div>
          <div className="section-title no-margin">
            {task.id} — {task.slug}
          </div>
          <p>Task-first details from checklist, kanban.md, branch state, and live session data.</p>
        </div>
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={onClose}
          aria-label="Close Kanban detail"
        >
          Close
        </button>
      </header>

      <section className="kanban-detail-section kanban-task-brief">
        <h3>Task brief</h3>
        <p className="kanban-detail-lede">{card.summary}</p>
        <p>
          <strong>What's left:</strong> {whatsLeftText}
        </p>
        <p className="kanban-branch-muted">Summary source: {card.summarySource}</p>
        <div className="kanban-card-overlays">
          <CardSignalBadges card={card} liveCockpitSessionIds={liveCockpitSessionIds} />
        </div>
        <dl className="kanban-detail-grid kanban-detail-status-grid">
          <div>
            <dt>Task status</dt>
            <dd>{metadataText(task.statusText, "unknown")}</dd>
          </div>
          <div>
            <dt>Checklist progress</dt>
            <dd>{task.progressPercent ?? 0}%</dd>
          </div>
          <div>
            <dt>Current lane</dt>
            <dd>{currentLaneLabel(card)}</dd>
          </div>
          <div>
            <dt>Substate</dt>
            <dd>{metadataText(metadata?.substate)}</dd>
          </div>
        </dl>
      </section>

      <section className="kanban-detail-section">
        <h3>Operator next step</h3>
        <p className="kanban-next-action-callout">{nextActionText}</p>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Run state</dt>
            <dd>{schedulerState}</dd>
          </div>
          <div>
            <dt>Last outcome</dt>
            <dd>{metadataText(scheduler?.lastOutcome)}</dd>
          </div>
          <div>
            <dt>PR / CI / review state</dt>
            <dd>
              {branchPr.prHref ? (
                <a href={branchPr.prHref} target="_blank" rel="noreferrer">
                  {branchPr.prLabel}
                </a>
              ) : (
                branchPr.prLabel
              )}
              <span className="kanban-branch-muted">
                {branchPr.prNumberLabel !== "—" ? ` · ${branchPr.prNumberLabel}` : ""} ·{" "}
                {branchPr.prStateLabel}
                {branchPr.prCiLabel !== "—" ? ` · CI ${branchPr.prCiLabel}` : ""}
              </span>
            </dd>
          </div>
          <div>
            <dt>Pi session</dt>
            <dd>{metadataText(scheduler?.piSession ?? traceability.reason)}</dd>
          </div>
          <div>
            <dt>Evidence</dt>
            <dd>{evidenceText}</dd>
          </div>
          <div>
            <dt>Last updated</dt>
            <dd>{metadataText(metadata?.lastUpdated)}</dd>
          </div>
        </dl>
        {blockerItems.length > 0 ? (
          <ul
            className="kanban-detail-list compact warning"
            aria-label="Current blockers and gates"
          >
            {blockerItems.map((reason) => (
              <li key={reason}>{reason}</li>
            ))}
          </ul>
        ) : (
          <p className="kanban-branch-muted">No explicit blocker or operator gate is recorded.</p>
        )}
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button active-toggle"
            disabled={!canStartTask}
            title={
              canStartTask
                ? "Start one Pi session that tries to complete this task from canonical task files."
                : [...workflowEligibility.reasons, ...dispatcherEligibility.reasons].join(" ")
            }
            onClick={() => void onStartDispatcher?.(task)}
          >
            Start task
          </button>
          {canResumeTask ? (
            <button
              type="button"
              className="secondary-button compact-button active-toggle"
              title={traceability.reason ?? "Start a replacement Pi RPC session for this run."}
              onClick={() => void onResumeDispatcher?.(task)}
            >
              Resume task run
            </button>
          ) : null}
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenTask(task)}
          >
            Open cockpit
          </button>
        </div>
        {dispatcherError ? <p className="kanban-error-text">{dispatcherError}</p> : null}
      </section>

      <section className="kanban-detail-section">
        <h3>Guardrails and blockers</h3>
        {metadata?.guardrails.length ? (
          <ul className="kanban-detail-list kanban-guardrail-list">
            {metadata.guardrails.map((guardrail) => {
              const status = getKanbanGuardrailStatus(guardrail);
              return (
                <li key={guardrail.label}>
                  <span aria-hidden="true">{status === "passed" ? "✓" : "□"}</span>
                  <span>
                    <strong>{guardrail.label}</strong>
                    <span className="kanban-guardrail-meta">
                      {kanbanGuardrailStatusLabel(status)}
                      {guardrail.group ? ` · ${guardrail.group}` : ""}
                      {guardrail.evidence ? ` · evidence: ${guardrail.evidence}` : ""}
                      {guardrail.reason ? ` · reason: ${guardrail.reason}` : ""}
                      {guardrail.command ? ` · command: ${guardrail.command}` : ""}
                    </span>
                  </span>
                  <button
                    type="button"
                    className="secondary-button compact-button"
                    onClick={() => onShowGuardrail(card, guardrail)}
                  >
                    Record result
                  </button>
                  {status === "failed" ? (
                    <button
                      type="button"
                      className="secondary-button compact-button"
                      onClick={() => onShowGuardrailPushback(card, guardrail)}
                    >
                      Create pushback
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p>No explicit guardrail metadata yet.</p>
        )}
        {metadata?.pushback ? (
          <dl className="kanban-detail-grid">
            <div>
              <dt>Failed check</dt>
              <dd>{metadataText(metadata.pushback.failedCheck)}</dd>
            </div>
            <div>
              <dt>Return criteria</dt>
              <dd>{metadataText(metadata.pushback.returnCriteria)}</dd>
            </div>
            <div>
              <dt>Observed</dt>
              <dd>{metadataText(metadata.pushback.observed)}</dd>
            </div>
            <div>
              <dt>Expected</dt>
              <dd>{metadataText(metadata.pushback.expected)}</dd>
            </div>
          </dl>
        ) : null}
        <button
          type="button"
          className="secondary-button compact-button"
          onClick={() => onShowGuardrail(card)}
        >
          Add guardrail result
        </button>
      </section>

      <section className="kanban-detail-section">
        <h3>Review and branch context</h3>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Repo</dt>
            <dd>{branchPr.repoLabel}</dd>
          </div>
          <div>
            <dt>Base branch</dt>
            <dd>{branchPr.baseBranch}</dd>
          </div>
          <div>
            <dt>Feature branch</dt>
            <dd>{branchPr.featureBranch}</dd>
          </div>
          <div>
            <dt>Task backlink in PR</dt>
            <dd>{branchPr.prTaskLinkLabel}</dd>
          </div>
          <div>
            <dt>Dirty state</dt>
            <dd className={`kanban-branch-state ${branchPr.dirtyTone}`}>
              {branchPr.dirtyStateLabel}
            </dd>
          </div>
        </dl>
        <details className="kanban-advanced-controls">
          <summary>Advanced branch diagnostics</summary>
          <dl className="kanban-detail-grid">
            <div>
              <dt>Deploy target</dt>
              <dd>{metadataText(metadata?.deployTarget)}</dd>
            </div>
            <div>
              <dt>Matched root</dt>
              <dd>
                {branchPr.matchedRootLabel ?? "—"}
                {branchPr.matchedRootKindLabel ? (
                  <span className="kanban-branch-muted"> · {branchPr.matchedRootKindLabel}</span>
                ) : null}
              </dd>
            </div>
            <div>
              <dt>Current branch</dt>
              <dd>{metadataText(branchPr.branchLabel)}</dd>
            </div>
            <div>
              <dt>Upstream</dt>
              <dd>{metadataText(branchPr.upstreamLabel)}</dd>
            </div>
            <div>
              <dt>Ahead/behind</dt>
              <dd>{metadataText(branchPr.aheadBehindLabel)}</dd>
            </div>
            <div>
              <dt>Target confidence</dt>
              <dd>{branchPr.targetConfidenceLabel}</dd>
            </div>
            <div>
              <dt>Approval boundary</dt>
              <dd>{branchPr.approvalBoundaryLabel}</dd>
            </div>
            <div>
              <dt>Lane source</dt>
              <dd>
                {card.laneSource} · {card.laneReason}
              </dd>
            </div>
          </dl>
        </details>
      </section>

      <section className="kanban-detail-section">
        <h3>Task files</h3>
        <p>
          {task.lock
            ? `Running lock: ${task.lock.owner} since ${task.lock.started}.`
            : "No active task lock in the workspace summary."}
        </p>
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "checklist.md")}
          >
            Checklist
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "plan.md")}
          >
            Plan
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onOpenArtifact(task, "trace.md")}
          >
            Trace
          </button>
          {metadata ? (
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => onOpenArtifact(task, "kanban.md")}
            >
              kanban.md
            </button>
          ) : null}
        </div>
        <p className="kanban-branch-muted">
          Checklist remains the lifecycle source of truth; kanban.md is operational run state.
        </p>
      </section>

      <details className="kanban-detail-section kanban-advanced-controls">
        <summary>Advanced policy and scheduler metadata</summary>
        <h3>Policy/debug summary</h3>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Mode</dt>
            <dd>{autonomy.modeLabel}</dd>
          </div>
          <div>
            <dt>Level</dt>
            <dd>
              {autonomy.levelLabel} · {autonomy.levelName}
            </dd>
          </div>
          <div>
            <dt>Lane persona</dt>
            <dd>{autonomy.lanePersona}</dd>
          </div>
          <div>
            <dt>Time/budget</dt>
            <dd>{autonomy.timeBudgetLabel}</dd>
          </div>
          <div>
            <dt>Current gate</dt>
            <dd>{autonomy.controlReason}</dd>
          </div>
          <div>
            <dt>Safety gates</dt>
            <dd>{autonomy.compactSafetySummary}</dd>
          </div>
        </dl>
        {autonomy.taskSpecificPolicy.allowedActions.length > 0 ||
        autonomy.taskSpecificPolicy.forbiddenActions.length > 0 ||
        autonomy.taskSpecificPolicy.stopConditions.length > 0 ? (
          <div className="kanban-autonomy-policy-grid">
            {autonomy.taskSpecificPolicy.allowedActions.length > 0 ? (
              <div>
                <h4>Task-specific allowed actions</h4>
                <ul className="kanban-detail-list compact">
                  {autonomy.taskSpecificPolicy.allowedActions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {autonomy.taskSpecificPolicy.forbiddenActions.length > 0 ? (
              <div>
                <h4>Task-specific forbidden actions</h4>
                <ul className="kanban-detail-list compact">
                  {autonomy.taskSpecificPolicy.forbiddenActions.map((action) => (
                    <li key={action}>{action}</li>
                  ))}
                </ul>
              </div>
            ) : null}
            {autonomy.taskSpecificPolicy.stopConditions.length > 0 ? (
              <div>
                <h4>Task-specific stop conditions</h4>
                <ul className="kanban-detail-list compact">
                  {autonomy.taskSpecificPolicy.stopConditions.map((condition) => (
                    <li key={condition}>{condition}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <p className="kanban-branch-muted">
            No task-specific policy exceptions beyond the compact safety gates.
          </p>
        )}
        <details className="kanban-advanced-controls">
          <summary>Debug: full merged policy lists</summary>
          <div className="kanban-autonomy-policy-grid">
            <div>
              <h4>Allowed actions</h4>
              <ul className="kanban-detail-list compact">
                {autonomy.allowedActions.map((action) => (
                  <li key={action}>{action}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Forbidden actions</h4>
              <ul className="kanban-detail-list compact">
                {autonomy.forbiddenActions.map((action) => (
                  <li key={action}>{action}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Stop conditions</h4>
              <ul className="kanban-detail-list compact">
                {autonomy.stopConditions.map((condition) => (
                  <li key={condition}>{condition}</li>
                ))}
              </ul>
            </div>
            <div>
              <h4>Eligibility gates</h4>
              {autonomy.gates.length > 0 ? (
                <ul className="kanban-detail-list compact warning">
                  {autonomy.gates.map((gate) => (
                    <li key={gate}>{gate}</li>
                  ))}
                </ul>
              ) : (
                <p>Eligible for a bounded dispatcher workflow run.</p>
              )}
            </div>
          </div>
        </details>

        <h3>Dispatcher workflow run</h3>
        <dl className="kanban-detail-grid">
          <div>
            <dt>Run ID</dt>
            <dd>{metadataText(scheduler?.runId)}</dd>
          </div>
          <div>
            <dt>Attempt</dt>
            <dd>{metadataText(scheduler?.attempt)}</dd>
          </div>
          <div>
            <dt>Controller</dt>
            <dd>{metadataText(scheduler?.controller)}</dd>
          </div>
          <div>
            <dt>Deadline</dt>
            <dd>{metadataText(scheduler?.deadline)}</dd>
          </div>
          <div>
            <dt>Last heartbeat</dt>
            <dd>{metadataText(scheduler?.lastHeartbeat)}</dd>
          </div>
          <div>
            <dt>Resume prompt</dt>
            <dd>{metadataText(metadata?.handoffResumePrompt, "No explicit resume prompt")}</dd>
          </div>
        </dl>
        {metadata?.modeType === "Dispatcher-managed" ? (
          <div
            className="kanban-autonomy-controls"
            aria-label="Advanced Pi RPC dispatcher controls"
          >
            <button
              type="button"
              className="secondary-button compact-button"
              disabled={!schedulerIsActive || !onRecordDispatcherOutcome || dispatcherSaving}
              title="Record a successful bounded dispatcher handoff."
              onClick={() => recordDispatcherOutcome("succeeded", "success")}
            >
              Record success
            </button>
            <button
              type="button"
              className="secondary-button compact-button"
              disabled={!schedulerIsActive || !onRecordDispatcherOutcome || dispatcherSaving}
              title="Record that the dispatcher needs operator input."
              onClick={() => recordDispatcherOutcome("needs-operator", "needs-operator")}
            >
              Needs operator
            </button>
            <button
              type="button"
              className="secondary-button compact-button danger-button"
              disabled={!schedulerIsActive || !onRecordDispatcherOutcome || dispatcherSaving}
              title="Record a failed dispatcher run and abort the Pi RPC session if available."
              onClick={() => recordDispatcherOutcome("failed", "failed")}
            >
              Record failure
            </button>
            <button
              type="button"
              className="secondary-button compact-button danger-button"
              disabled={!schedulerIsActive || !onRecordDispatcherOutcome || dispatcherSaving}
              title="Record that the dispatcher exceeded its budget and abort the Pi RPC session if available."
              onClick={() => recordDispatcherOutcome("timeout", "timeout")}
            >
              Mark timeout
            </button>
            <button
              type="button"
              className="secondary-button compact-button danger-button"
              disabled={!schedulerIsActive || !onRecordDispatcherOutcome || dispatcherSaving}
              title="Abort the Pi RPC session if available and record a cancelled dispatcher run."
              onClick={() => recordDispatcherOutcome("cancelled", "cancelled")}
            >
              Stop dispatcher
            </button>
            <button
              type="button"
              className="secondary-button compact-button"
              onClick={() => onShowTransition(card)}
            >
              Escalate via transition
            </button>
          </div>
        ) : null}
        <p className="kanban-branch-muted">
          Pi RPC actions run one GUI-owned single-card dispatcher workflow only. They do not launch
          a global queue, headless daemon, merge, deploy, or bypass guardrails.
        </p>
      </details>

      <details className="kanban-detail-section kanban-advanced-controls">
        <summary>Raw transitions and warnings</summary>
        {metadata?.transitions.length ? (
          <ul className="kanban-detail-list">
            {metadata.transitions.map((transition) => (
              <li key={transition.raw}>{transition.raw}</li>
            ))}
          </ul>
        ) : (
          <p>No raw transition history yet.</p>
        )}
        {metadata?.warnings.length ? (
          <ul className="kanban-detail-list warning">
            {metadata.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        ) : null}
        <div className="kanban-detail-actions">
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onShowTransition(card)}
          >
            Open transition form
          </button>
        </div>
      </details>
    </aside>
  );
}

export function KanbanBoardPane({
  workspace,
  selectedTaskPath,
  onOpenTask,
  onOpenArtifact,
  onApplyTransition,
  onApplyGuardrail,
  onStartDispatcher,
  onResumeDispatcher,
  onRecordDispatcherOutcome,
  allReposGitStatus,
  liveCockpitSessionIds = [],
}: {
  workspace: WorkspaceSummary | null;
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenArtifact: (task: TaskSummary, fileName: string) => void;
  onApplyTransition?: ApplyTransitionHandler;
  onApplyGuardrail?: ApplyGuardrailHandler;
  onStartDispatcher?: StartDispatcherHandler;
  onResumeDispatcher?: ResumeDispatcherHandler;
  onRecordDispatcherOutcome?: RecordDispatcherOutcomeHandler;
  allReposGitStatus?: MultiRepoGitStatus | null;
  liveCockpitSessionIds?: number[];
}) {
  const persistedFilters = useMemo(() => loadKanbanFilterPrefs(), []);
  const [search, setSearch] = useState("");
  const [selectedEpicIds, setSelectedEpicIds] = useState<string[]>(
    () => persistedFilters.selectedEpicIds ?? [],
  );
  const [selectedLaneIds, setSelectedLaneIds] = useState<KanbanLaneId[]>(
    () => persistedFilters.selectedLaneIds ?? ALL_LANE_IDS,
  );
  const [selectedStatuses, setSelectedStatuses] = useState<StatusFilter[]>(
    () => persistedFilters.selectedStatuses ?? ALL_STATUS_IDS,
  );
  const [filtersCollapsed, setFiltersCollapsed] = useState(
    () => persistedFilters.filtersCollapsed ?? true,
  );
  const [epicFilterTouched, setEpicFilterTouched] = useState(
    () => persistedFilters.epicFilterTouched ?? false,
  );
  const [detailTaskPath, setDetailTaskPath] = useState<string | null>(null);
  const [transitionTaskPath, setTransitionTaskPath] = useState<string | null>(null);
  const [transitionDraft, setTransitionDraft] = useState<KanbanTransitionDraft | undefined>();
  const [transitionSaving, setTransitionSaving] = useState(false);
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [guardrailDraft, setGuardrailDraft] = useState<{
    taskPath: string;
    guardrail?: KanbanGuardrail;
  } | null>(null);
  const [guardrailSaving, setGuardrailSaving] = useState(false);
  const [guardrailError, setGuardrailError] = useState<string | null>(null);
  const [dispatcherSaving, setDispatcherSaving] = useState(false);
  const [dispatcherError, setDispatcherError] = useState<string | null>(null);

  useEffect(() => {
    persistKanbanFilterPrefs({
      selectedEpicIds,
      selectedLaneIds,
      selectedStatuses,
      filtersCollapsed,
      epicFilterTouched,
    });
  }, [epicFilterTouched, filtersCollapsed, selectedEpicIds, selectedLaneIds, selectedStatuses]);

  const allCards = useMemo(() => deriveKanbanCards(workspace?.epics ?? []), [workspace]);

  const contextualEpicId = useMemo(() => {
    if (!workspace || !selectedTaskPath) return null;
    return (
      workspace.epics.find((epic) => epic.tasks.some((task) => task.path === selectedTaskPath))
        ?.id ?? null
    );
  }, [workspace, selectedTaskPath]);

  const effectiveSelectedEpicIds = useMemo(
    () =>
      !epicFilterTouched && selectedEpicIds.length === 0 ? allEpicIds(workspace) : selectedEpicIds,
    [epicFilterTouched, selectedEpicIds, workspace],
  );

  const query = normalizeSearch(search);
  const filteredCards = useMemo(
    () =>
      allCards.filter(
        (card) =>
          effectiveSelectedEpicIds.includes(card.epicId) &&
          selectedLaneIds.includes(card.laneId) &&
          cardMatchesStatus(card, selectedStatuses) &&
          cardMatchesSearch(card, query),
      ),
    [allCards, effectiveSelectedEpicIds, query, selectedLaneIds, selectedStatuses],
  );
  const groupedCards = useMemo(() => groupKanbanCardsByLane(filteredCards), [filteredCards]);
  const visibleLanes = useMemo(
    () => KANBAN_LANES.filter((lane) => selectedLaneIds.includes(lane.id)),
    [selectedLaneIds],
  );
  const detailCard = useMemo(
    () => filteredCards.find((card) => card.task.path === detailTaskPath) ?? null,
    [detailTaskPath, filteredCards],
  );
  const transitionCard = useMemo(
    () => allCards.find((card) => card.task.path === transitionTaskPath) ?? null,
    [allCards, transitionTaskPath],
  );
  const guardrailCard = useMemo(
    () => allCards.find((card) => card.task.path === guardrailDraft?.taskPath) ?? null,
    [allCards, guardrailDraft?.taskPath],
  );

  function openTransition(card: KanbanCard, draft?: KanbanTransitionDraft) {
    setTransitionError(null);
    setTransitionDraft(draft);
    setTransitionTaskPath(card.task.path);
  }

  function openGuardrail(card: KanbanCard, guardrail?: KanbanGuardrail) {
    setGuardrailError(null);
    setGuardrailDraft({ taskPath: card.task.path, guardrail });
  }

  function openGuardrailPushback(card: KanbanCard, guardrail: KanbanGuardrail) {
    const evidence = guardrail.evidence ?? card.metadata?.handoffEvidence ?? "";
    openTransition(card, {
      targetLane: "Coding",
      substate: "Failed guardrail",
      reason: `Return for failed guardrail: ${guardrail.label}.`,
      nextAction: `Resolve failed guardrail: ${guardrail.label}.`,
      resumePrompt: `Resume ${card.task.id} by fixing the failed guardrail: ${guardrail.label}.`,
      evidence,
      pushback: {
        failedCheck: guardrail.label,
        observed: guardrail.reason ?? "Guardrail failed; see evidence.",
        expected: "Guardrail passes or is explicitly waived with a reason.",
        repro: guardrail.command ?? "Re-run the recorded guardrail command or smoke steps.",
        evidence,
        returnCriteria: `${guardrail.label} is passed or explicitly skipped with operator-approved reason.`,
      },
    });
  }

  async function submitTransition(request: KanbanTransitionRequest) {
    if (!transitionCard || !onApplyTransition) return;
    setTransitionSaving(true);
    setTransitionError(null);
    try {
      await onApplyTransition(transitionCard.task, request);
      setTransitionTaskPath(null);
      setTransitionDraft(undefined);
      setDetailTaskPath(transitionCard.task.path);
    } catch (error) {
      setTransitionError(error instanceof Error ? error.message : String(error));
    } finally {
      setTransitionSaving(false);
    }
  }

  async function submitGuardrail(request: KanbanGuardrailUpdateRequest) {
    if (!guardrailCard || !onApplyGuardrail) return;
    setGuardrailSaving(true);
    setGuardrailError(null);
    try {
      await onApplyGuardrail(guardrailCard.task, request);
      setGuardrailDraft(null);
      setDetailTaskPath(guardrailCard.task.path);
    } catch (error) {
      setGuardrailError(error instanceof Error ? error.message : String(error));
    } finally {
      setGuardrailSaving(false);
    }
  }

  async function startDispatcher(task: TaskSummary) {
    if (!onStartDispatcher) return;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await onStartDispatcher(task);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  async function resumeDispatcher(task: TaskSummary) {
    if (!onResumeDispatcher) return;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await onResumeDispatcher(task);
      setDetailTaskPath(task.path);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  async function recordDispatcherOutcome(
    task: TaskSummary,
    runState: KanbanSchedulerRunState,
    outcome: string,
  ) {
    if (!onRecordDispatcherOutcome) return;
    setDispatcherSaving(true);
    setDispatcherError(null);
    try {
      await onRecordDispatcherOutcome(task, runState, outcome);
      setDetailTaskPath(task.path);
    } catch (error) {
      setDispatcherError(error instanceof Error ? error.message : String(error));
    } finally {
      setDispatcherSaving(false);
    }
  }

  if (!workspace) {
    return (
      <EmptyState
        title="Workspace unavailable"
        body="The Kanban board needs the current workspace summary before it can derive lanes."
      />
    );
  }

  return (
    <div className="kanban-board-pane" data-testid="kanban-board-pane">
      <div className="kanban-toolbar" aria-label="Kanban controls">
        <input
          className="kanban-search-input"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search tasks, epics, status, branch, next action"
          aria-label="Search Kanban cards"
        />
        <div className="kanban-toolbar-actions">
          <button
            type="button"
            className="tab"
            onClick={() => setFiltersCollapsed((collapsed) => !collapsed)}
            aria-expanded={!filtersCollapsed}
            aria-controls="kanban-filter-panel"
          >
            Filters
          </button>
        </div>
      </div>

      {!filtersCollapsed ? (
        <div
          className="kanban-filter-panel"
          id="kanban-filter-panel"
          aria-label="Kanban multi-select filters"
        >
          <fieldset>
            <legend>Epics</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => {
                  setEpicFilterTouched(true);
                  setSelectedEpicIds(allEpicIds(workspace));
                }}
              >
                All epics
              </button>
              {contextualEpicId ? (
                <button
                  type="button"
                  className="kanban-filter-button"
                  onClick={() => {
                    setEpicFilterTouched(true);
                    setSelectedEpicIds([contextualEpicId]);
                  }}
                >
                  Focus current epic
                </button>
              ) : null}
              {workspace.epics.map((epic) => (
                <KanbanFilterToggle
                  key={epic.path}
                  label={`${epic.id} — ${epic.slug}`}
                  ariaLabel={`Epic: ${epic.id} — ${epic.slug}`}
                  checked={effectiveSelectedEpicIds.includes(epic.id)}
                  onChange={() => {
                    setEpicFilterTouched(true);
                    setSelectedEpicIds((values) =>
                      toggleValue(
                        !epicFilterTouched && values.length === 0 ? allEpicIds(workspace) : values,
                        epic.id,
                      ),
                    );
                  }}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Lanes</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => setSelectedLaneIds(ALL_LANE_IDS)}
              >
                All lanes
              </button>
              {KANBAN_LANES.map((lane) => (
                <KanbanFilterToggle
                  key={lane.id}
                  label={lane.title}
                  ariaLabel={`Lane: ${lane.title}`}
                  checked={selectedLaneIds.includes(lane.id)}
                  onChange={() => setSelectedLaneIds((values) => toggleValue(values, lane.id))}
                />
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Status and overlays</legend>
            <div className="kanban-filter-row">
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => setSelectedStatuses(ALL_STATUS_IDS)}
              >
                All states
              </button>
              <button
                type="button"
                className="kanban-filter-button"
                onClick={() => setSelectedStatuses(["todo", "active"])}
              >
                Hide done
              </button>
              {STATUS_OPTIONS.map((option) => (
                <KanbanFilterToggle
                  key={option.id}
                  label={option.label}
                  ariaLabel={`Status: ${option.label}`}
                  checked={selectedStatuses.includes(option.id)}
                  onChange={() => setSelectedStatuses((values) => toggleValue(values, option.id))}
                />
              ))}
            </div>
          </fieldset>
        </div>
      ) : null}

      {filteredCards.length === 0 ? (
        <p className="kanban-empty-board" role="status">
          No Kanban cards match the current filters. Clear filters or search to bring cards back.
        </p>
      ) : null}

      <div className={`kanban-board-workspace ${detailCard ? "has-detail" : ""}`}>
        <div
          className="kanban-lanes"
          aria-label="Kanban lanes"
          style={{
            gridTemplateColumns: `repeat(${Math.max(visibleLanes.length, 1)}, minmax(220px, 1fr))`,
          }}
        >
          {visibleLanes.map((lane) => {
            const laneCards = groupedCards[lane.id];
            return (
              <section className="kanban-lane" key={lane.id} aria-label={`${lane.title} lane`}>
                <div className="kanban-lane-header">
                  <div>
                    <h2>{lane.title}</h2>
                    <p>{lane.description}</p>
                  </div>
                  <span className="kanban-lane-count">{laneCards.length}</span>
                </div>
                <div className="kanban-lane-cards">
                  {laneCards.length > 0 ? (
                    laneCards.map((card) => (
                      <KanbanCardView
                        key={card.task.path}
                        card={card}
                        selected={selectedTaskPath === card.task.path}
                        onShowDetails={(nextCard) => setDetailTaskPath(nextCard.task.path)}
                        onStartDispatcher={
                          onStartDispatcher ? (task) => startDispatcher(task) : undefined
                        }
                        liveCockpitSessionIds={liveCockpitSessionIds}
                      />
                    ))
                  ) : (
                    <div className="kanban-empty-lane">No matching cards</div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
        {detailCard ? (
          <KanbanDetailRail
            card={detailCard}
            onClose={() => setDetailTaskPath(null)}
            onOpenTask={onOpenTask}
            onOpenArtifact={onOpenArtifact}
            onShowTransition={(nextCard) => openTransition(nextCard)}
            onShowGuardrail={(nextCard, guardrail) => openGuardrail(nextCard, guardrail)}
            onShowGuardrailPushback={openGuardrailPushback}
            onStartDispatcher={onStartDispatcher ? (task) => startDispatcher(task) : undefined}
            onResumeDispatcher={onResumeDispatcher ? (task) => resumeDispatcher(task) : undefined}
            onRecordDispatcherOutcome={
              onRecordDispatcherOutcome
                ? (task, runState, outcome) => recordDispatcherOutcome(task, runState, outcome)
                : undefined
            }
            dispatcherSaving={dispatcherSaving}
            dispatcherError={dispatcherError}
            allReposGitStatus={allReposGitStatus}
            liveCockpitSessionIds={liveCockpitSessionIds}
          />
        ) : null}
        {transitionCard && onApplyTransition ? (
          <KanbanTransitionModal
            card={transitionCard}
            initialDraft={transitionDraft}
            saving={transitionSaving}
            error={transitionError}
            onCancel={() => {
              setTransitionTaskPath(null);
              setTransitionDraft(undefined);
            }}
            onSubmit={(request) => void submitTransition(request)}
          />
        ) : null}
        {guardrailCard && guardrailDraft && onApplyGuardrail ? (
          <KanbanGuardrailModal
            card={guardrailCard}
            initialGuardrail={guardrailDraft.guardrail}
            saving={guardrailSaving}
            error={guardrailError}
            onCancel={() => setGuardrailDraft(null)}
            onSubmit={(request) => void submitGuardrail(request)}
          />
        ) : null}
      </div>
    </div>
  );
}
