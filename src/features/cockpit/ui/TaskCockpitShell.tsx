import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  visibleCockpitTabs,
  type CockpitTabAvailability,
  type CockpitTabId,
} from "../domain/taskCockpitShell";
import { packCockpitTabs } from "./cockpitTabLayout";
import type { EpicSummary, TaskSummary } from "../../../types";
import { TaskStatusCockpitMeta } from "../../../shared/ui/StructuredChecklistPane";
import { deriveTaskBriefSelection } from "../../kanban/model/kanbanBoard";
import type { KanbanMetadata } from "../../../shared/kanban";
import type { CreateSessionIntake } from "../../../store/slices/harnessSlice";
import { TaskCockpitBrief } from "./TaskCockpitBrief";
import { deriveTaskNowLine } from "../domain/taskNowLine";

export function TaskCockpitHeader({
  epic,
  task,
  isPlanning,
  kanbanLaneTitle,
  kanbanMetadata = null,
  createRequest,
  sessionControl,
  checklistContent = null,
}: {
  epic: EpicSummary | null;
  task: TaskSummary | null;
  isPlanning: boolean;
  kanbanLaneTitle?: string | null;
  kanbanMetadata?: KanbanMetadata | null;
  createRequest?: { sessionId: number; intake: CreateSessionIntake } | null;
  sessionControl?: ReactNode;
  checklistContent?: string | null;
}) {
  const brief = task ? deriveTaskBriefSelection(task, kanbanMetadata) : null;
  const briefText = brief && brief.source !== "task slug" ? brief.text : null;
  const nowLine = task ? deriveTaskNowLine(checklistContent) : null;
  const planningChip = isPlanning ? (
    <span className="task-cockpit-planning-chip" aria-label="Guided task planning session">
      Planning
    </span>
  ) : null;
  return (
    <section className="task-cockpit-header">
      <div className="task-cockpit-title-block">
        <div className="task-cockpit-title-row">
          {briefText || nowLine ? <TaskCockpitBrief text={briefText} nowLine={nowLine} /> : null}
          {epic ? <span className="task-cockpit-epic-chip">{epic.id}</span> : null}
          <div className="task-cockpit-title">
            {task ? `${task.id} — ${task.slug}` : "No live task"}
          </div>
          {!task && createRequest ? (
            <TaskCockpitBrief
              key={createRequest.sessionId}
              label="Create request"
              text={`Type: ${createRequest.intake.taskTypeLabel}\n\n${createRequest.intake.idea || "No rough idea was given."}`}
            />
          ) : null}
          {task ? (
            <TaskStatusCockpitMeta
              task={task}
              kanbanLaneTitle={kanbanLaneTitle}
              contextChip={planningChip}
            />
          ) : (
            planningChip
          )}
        </div>
      </div>
      {sessionControl}
    </section>
  );
}

const COCKPIT_TAB_TOOLTIPS: Partial<Record<CockpitTabId, string>> = {
  session: "AI conversation feed.",
  general:
    "Cost and performance insights. Use it to find inefficiencies and optimise agentic workflow.",
  plan: "Task’s implementation plan.",
  "tech-spec": "Task’s technical specification.",
  checklist: "Task’s progress.",
  git: "Repository changes.",
  ai: "AI messages and tool activity for easier inspection.",
  details: "Task’s operational details.",
  trace: "Task’s work history. In most cases not intended for operator.",
};

function observeCockpitTabLayout(nav: HTMLElement) {
  const rail = nav.firstElementChild;
  if (!(rail instanceof HTMLElement)) return;
  const buttons = Array.from(rail.querySelectorAll<HTMLButtonElement>(".task-cockpit-tab"));
  const repack = () => {
    const navStyle = getComputedStyle(nav);
    const availableWidth =
      nav.clientWidth -
      (parseFloat(navStyle.paddingLeft) || 0) -
      (parseFloat(navStyle.paddingRight) || 0);
    const gap = parseFloat(getComputedStyle(rail).rowGap) || 0;
    const placements = packCockpitTabs(
      buttons.map((button) => button.getBoundingClientRect().width),
      availableWidth,
      gap,
    );
    buttons.forEach((button, index) => {
      button.style.gridRow = String(placements[index].row);
      const offset =
        button.dataset.secondary === "true"
          ? Math.max(
              placements[index].offset,
              availableWidth - button.getBoundingClientRect().width,
            )
          : placements[index].offset;
      button.style.marginLeft = `${offset}px`;
    });
  };
  repack();
  if (typeof ResizeObserver === "undefined") return;
  const observer = new ResizeObserver(repack);
  observer.observe(nav);
  buttons.forEach((button) => observer.observe(button));
  return () => observer.disconnect();
}

function compactGitCount(value: number | string | null): string | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value > 0 ? String(value) : null;
  }
  if (typeof value !== "string") return null;
  const match = /^([1-9][0-9]*)(\+| · Last-known(?: \/ incomplete)?)?$/.exec(value);
  if (!match || match[0] !== value) return null;
  return `${match[1]}${match[2] === "+" || match[2]?.endsWith(" / incomplete") ? "+" : ""}`;
}

export function TaskCockpitTabs({
  activeTab,
  hasAssignedTask,
  tabAvailability,
  gitBadgeCount,
  frictionBadgeCount,
  smokeBadgeCount,
  checklistProgress,
  onSelectTab,
}: {
  activeTab: CockpitTabId;
  hasAssignedTask: boolean;
  tabAvailability: CockpitTabAvailability;
  gitBadgeCount: number | string | null;
  frictionBadgeCount: number;
  smokeBadgeCount: number;
  checklistProgress: { total: number; checked: number } | null;
  onSelectTab: (tabId: CockpitTabId) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const nav = navRef.current;
    if (nav) return observeCockpitTabLayout(nav);
  });

  return (
    <nav ref={navRef} className="task-cockpit-tabs" aria-label="Cockpit task tabs">
      <div className="task-cockpit-tab-rail">
        {visibleCockpitTabs(tabAvailability, hasAssignedTask).map((tab) => {
          const badge =
            tab.id === "git"
              ? compactGitCount(gitBadgeCount)
              : tab.id === "friction" && frictionBadgeCount > 0
                ? String(frictionBadgeCount)
                : tab.id === "smoke-screenshots" && smokeBadgeCount > 0
                  ? String(smokeBadgeCount)
                  : tab.id === "checklist" && checklistProgress && checklistProgress.total > 0
                    ? `${checklistProgress.checked}/${checklistProgress.total}`
                    : null;
          const tooltip = COCKPIT_TAB_TOOLTIPS[tab.id];
          return (
            <button
              key={tab.id}
              type="button"
              className={`task-cockpit-tab${tab.id === "trace" ? " secondary" : ""}${activeTab === tab.id ? " active" : ""}`}
              data-secondary={tab.id === "trace" ? "true" : undefined}
              onClick={() => onSelectTab(tab.id)}
              aria-pressed={activeTab === tab.id}
              aria-label={tab.id === "git" ? `Git${badge ? ` ${badge}` : ""}` : undefined}
              title={tooltip}
              aria-description={tooltip}
            >
              <span aria-hidden="true">{tab.icon}</span>
              <span>{tab.label}</span>
              {badge ? <span className="task-cockpit-tab-badge">{badge}</span> : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
