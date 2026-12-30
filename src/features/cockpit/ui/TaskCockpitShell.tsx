import { useLayoutEffect, useRef, type ReactNode } from "react";
import {
  cockpitTabBadge,
  cockpitTabTooltip,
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
import { TaskCockpitCreateRequest } from "./TaskCockpitCreateRequest";

export function TaskCockpitHeader({
  epic,
  task,
  isPlanning,
  kanbanLaneTitle,
  kanbanMetadata = null,
  createRequest,
  signals,
  sessionControl,
}: {
  epic: EpicSummary | null;
  task: TaskSummary | null;
  isPlanning: boolean;
  kanbanLaneTitle?: string | null;
  kanbanMetadata?: KanbanMetadata | null;
  createRequest?: { sessionId: number; intake: CreateSessionIntake } | null;
  signals?: ReactNode;
  sessionControl?: ReactNode;
}) {
  const brief = task && deriveTaskBriefSelection(task, kanbanMetadata);
  const planningChip = isPlanning ? (
    <span className="task-cockpit-planning-chip" aria-label="Guided task planning session">
      Planning
    </span>
  ) : null;
  return (
    <section className="task-cockpit-header">
      <div className="task-cockpit-title-block task-cockpit-title-row">
        {brief && brief.source !== "task slug" && <TaskCockpitBrief>{brief.text}</TaskCockpitBrief>}
        {epic && <span className="task-cockpit-epic-chip">{epic.id}</span>}
        <div className="task-cockpit-title">
          {task ? `${task.id} — ${task.slug}` : "No live task"}
        </div>
        {signals}
        {!task && createRequest && (
          <TaskCockpitCreateRequest key={createRequest.sessionId} intake={createRequest.intake} />
        )}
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
      {sessionControl}
    </section>
  );
}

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

export function TaskCockpitTabs({
  activeTab,
  hasAssignedTask,
  tabAvailability,
  gitBadgeCount,
  frictionBadge,
  smokeBadgeCount,
  briefQuestions,
  checklistProgress,
  onSelectTab,
}: {
  activeTab: CockpitTabId;
  hasAssignedTask: boolean;
  tabAvailability: CockpitTabAvailability;
  gitBadgeCount: number | string | null;
  frictionBadge: { label: string; description: string } | null;
  smokeBadgeCount: number;
  briefQuestions?: number;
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
          const { badge, label, waiting } = cockpitTabBadge(tab.id, {
            gitBadgeCount,
            frictionBadge,
            smokeBadgeCount,
            checklistProgress,
            briefQuestions,
          });
          const tooltip = waiting ?? cockpitTabTooltip(tab.id, hasAssignedTask);
          return (
            <button
              key={tab.id}
              type="button"
              className={`task-cockpit-tab${tab.id === "trace" ? " secondary" : ""}${activeTab === tab.id ? " active" : ""}`}
              data-secondary={tab.id === "trace" ? "true" : undefined}
              onClick={() => onSelectTab(tab.id)}
              aria-pressed={activeTab === tab.id}
              aria-label={label}
              title={tooltip}
              aria-description={tooltip}
            >
              <span aria-hidden="true">{tab.icon}</span>
              <span>{tab.label}</span>
              {badge ? (
                <span className={`task-cockpit-tab-badge${waiting ? " is-waiting" : ""}`}>
                  {badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
