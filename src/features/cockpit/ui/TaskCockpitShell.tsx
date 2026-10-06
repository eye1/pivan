import { visibleCockpitTabs, type CockpitTabId } from "../domain/taskCockpitShell";
import type { EpicSummary, TaskSummary } from "../../../types";
import { TaskStatusCockpitMeta } from "../../../shared/ui/StructuredChecklistPane";

export function TaskCockpitHeader({
  epic,
  task,
  isPlanning,
}: {
  epic: EpicSummary | null;
  task: TaskSummary | null;
  isPlanning: boolean;
}) {
  return (
    <section className="task-cockpit-header">
      <div className="task-cockpit-title-block">
        <div className="task-cockpit-title-row">
          {epic ? <span className="task-cockpit-epic-chip">{epic.id}</span> : null}
          <div className="task-cockpit-title">
            {task ? `${task.id} — ${task.slug}` : "No live task"}
          </div>
          {isPlanning ? (
            <span className="task-cockpit-planning-chip" aria-label="Guided task planning session">
              Planning
            </span>
          ) : null}
          {task ? <TaskStatusCockpitMeta task={task} /> : null}
        </div>
      </div>
    </section>
  );
}

export function TaskCockpitTabs({
  activeTab,
  hasReadableTechSpec,
  diffBadgeCount,
  gitBadgeCount,
  frictionBadgeCount,
  smokeBadgeCount,
  checklistProgress,
  onSelectTab,
}: {
  activeTab: CockpitTabId;
  hasReadableTechSpec: boolean;
  diffBadgeCount: number;
  gitBadgeCount: number;
  frictionBadgeCount: number;
  smokeBadgeCount: number;
  checklistProgress: { total: number; checked: number } | null;
  onSelectTab: (tabId: CockpitTabId) => void;
}) {
  return (
    <nav className="task-cockpit-tabs" aria-label="Cockpit task tabs">
      {visibleCockpitTabs(hasReadableTechSpec).map((tab) => {
        const badge =
          tab.id === "diff" && diffBadgeCount > 0
            ? String(diffBadgeCount)
            : tab.id === "git" && gitBadgeCount > 0
              ? String(gitBadgeCount)
              : tab.id === "friction" && frictionBadgeCount > 0
                ? String(frictionBadgeCount)
                : tab.id === "smoke-screenshots" && smokeBadgeCount > 0
                  ? String(smokeBadgeCount)
                  : tab.id === "checklist" && checklistProgress && checklistProgress.total > 0
                    ? `${checklistProgress.checked}/${checklistProgress.total}`
                    : null;
        return (
          <button
            key={tab.id}
            type="button"
            className={`task-cockpit-tab${activeTab === tab.id ? " active" : ""}`}
            onClick={() => onSelectTab(tab.id)}
            aria-pressed={activeTab === tab.id}
          >
            <span aria-hidden="true">{tab.icon}</span>
            <span>{tab.label}</span>
            {badge ? <span className="task-cockpit-tab-badge">{badge}</span> : null}
          </button>
        );
      })}
    </nav>
  );
}
