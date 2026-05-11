import type { EpicSummary, TaskSummary } from "../types";
import {
  computeEpicProgressPercent,
  filterVisibleTasks,
  groupTasksByStatus,
  isActiveTask,
  isDoneTask,
  isOngoingEpic,
  joinPath,
} from "../parsers";
import { TaskProgressBar } from "../sharedComponents";
import { TaskBucket } from "./TaskBucket";

// Helpers

function formatOngoingEpicCounts(tasks: TaskSummary[]) {
  let done = 0;
  let active = 0;
  let proposed = 0;

  tasks.forEach((task) => {
    const status = task.statusText ?? "";
    if (status.startsWith("❌")) {
      return;
    }
    if (isDoneTask(task)) {
      done += 1;
      return;
    }
    if (isActiveTask(task)) {
      active += 1;
      return;
    }
    proposed += 1;
  });

  const parts = [`${done} done`, `${active} active`];
  if (proposed > 0) {
    parts.push(`${proposed} proposed`);
  }
  return parts.join(" · ");
}

// EpicTaskGroup — renders an epic group heading + nested TaskBucket lists

export function EpicTaskGroup({
  title,
  epics,
  selectedEpicId,
  selectedTaskPath,
  hideCompletedTasks,
  headerActions,
  onToggleEpic,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
  onRevealEpic,
  onOpenFile,
  onCopyTaskCommand,
}: {
  title: string;
  epics: EpicSummary[];
  selectedEpicId: string | null;
  selectedTaskPath: string | null;
  hideCompletedTasks: boolean;
  headerActions?: React.ReactNode;
  onToggleEpic: (epicId: string) => void;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
  onRevealEpic: (epicPath: string) => void;
  onOpenFile: (path: string, source: "project" | "task-artifact" | "task-cockpit") => Promise<void>;
  onCopyTaskCommand: (command: string) => void;
}) {
  if (epics.length === 0) {
    return null;
  }

  return (
    <section>
      <div className="section-title-row">
        <div className="section-title no-margin">{title}</div>
        {headerActions ? <div className="task-filter-row">{headerActions}</div> : null}
      </div>
      <ul className="tree-list">
        {epics.map((epic) => {
          const visibleTasks = filterVisibleTasks(epic.tasks, hideCompletedTasks);
          const groupedTasks = groupTasksByStatus(visibleTasks);
          const epicProgressPercent = computeEpicProgressPercent(epic.tasks);
          const ongoingEpic = isOngoingEpic(epic);
          const ongoingCountsLabel = formatOngoingEpicCounts(epic.tasks);

          return (
            <li key={epic.path}>
              <button
                className={
                  selectedEpicId === epic.id
                    ? "tree-button task-button epic-button active"
                    : "tree-button task-button epic-button"
                }
                onClick={() => onToggleEpic(epic.id)}
              >
                <span className="epic-button-main">
                  <span className="epic-chevron" aria-hidden="true">
                    {selectedEpicId === epic.id ? "▾" : "▸"}
                  </span>
                  <span className="epic-id">{epic.id}</span>
                  <span className="tree-meta epic-slug">{epic.slug}</span>
                </span>
                <span className="task-button-meta epic-button-meta">
                  <span className="tree-meta">{visibleTasks.length} tasks</span>
                  {ongoingEpic ? (
                    <span className="tree-meta epic-count-summary">{ongoingCountsLabel}</span>
                  ) : (
                    <>
                      <TaskProgressBar
                        percent={epicProgressPercent}
                        progressText={`${epicProgressPercent}%`}
                      />
                      <span className="tree-meta epic-progress-label">{epicProgressPercent}%</span>
                    </>
                  )}
                </span>
              </button>
              {selectedEpicId === epic.id ? (
                <ul className="tree-list nested">
                  <li>
                    <div className="epic-inline-actions">
                      <span
                        className="task-inline-link"
                        onClick={() => {
                          void onOpenFile(joinPath(epic.path, "epic.md"), "task-artifact");
                        }}
                      >
                        📘 epic.md
                      </span>
                      <span
                        className="task-inline-link"
                        onClick={() => {
                          void onOpenFile(joinPath(epic.path, "INDEX.md"), "task-artifact");
                        }}
                      >
                        🗂 INDEX.md
                      </span>
                      <span
                        className="task-inline-link"
                        onClick={() => {
                          onRevealEpic(epic.path);
                        }}
                      >
                        📁 Reveal
                      </span>
                    </div>
                  </li>
                  <TaskBucket
                    title="Todo"
                    tasks={groupedTasks.todo}
                    epicId={epic.id}
                    selectedTaskPath={selectedTaskPath}
                    onOpenTask={onOpenTask}
                    onOpenTaskArtifact={onOpenTaskArtifact}
                    onRevealTask={onRevealTask}
                    onCopyTaskCommand={onCopyTaskCommand}
                  />
                  <TaskBucket
                    title="Active"
                    tasks={groupedTasks.active}
                    epicId={epic.id}
                    selectedTaskPath={selectedTaskPath}
                    onOpenTask={onOpenTask}
                    onOpenTaskArtifact={onOpenTaskArtifact}
                    onRevealTask={onRevealTask}
                    onCopyTaskCommand={onCopyTaskCommand}
                  />
                  {!hideCompletedTasks ? (
                    <TaskBucket
                      title="Done"
                      tasks={groupedTasks.done}
                      epicId={epic.id}
                      selectedTaskPath={selectedTaskPath}
                      onOpenTask={onOpenTask}
                      onOpenTaskArtifact={onOpenTaskArtifact}
                      onRevealTask={onRevealTask}
                      onCopyTaskCommand={onCopyTaskCommand}
                    />
                  ) : null}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
