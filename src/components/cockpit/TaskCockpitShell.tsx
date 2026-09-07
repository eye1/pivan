import { visibleCockpitTabs, type CockpitTabId } from "../../lib/taskCockpitShell";
import type { EpicSummary, TaskSummary } from "../../types";
import { workspaceRelativePath } from "../../utils";
import { TaskStatusCockpitMeta } from "../StructuredChecklistPane";

export function TaskCockpitHeader({
  epic,
  task,
  isPlanning,
  editingNowPath,
  workspaceRoot,
  onRevealEditingPath,
}: {
  epic: EpicSummary | null;
  task: TaskSummary | null;
  isPlanning: boolean;
  editingNowPath: string | null;
  workspaceRoot: string | null;
  onRevealEditingPath: (path: string) => void;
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
        {editingNowPath ? (
          <div className="task-cockpit-live-row">
            <span className="agent-activity-dot pulsing" />
            <button
              className="agent-activity-file-link"
              onClick={() => onRevealEditingPath(editingNowPath)}
            >
              {workspaceRelativePath(editingNowPath, workspaceRoot)}
            </button>
          </div>
        ) : null}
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
  checklistProgress,
  onSelectTab,
}: {
  activeTab: CockpitTabId;
  hasReadableTechSpec: boolean;
  diffBadgeCount: number;
  gitBadgeCount: number;
  frictionBadgeCount: number;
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
