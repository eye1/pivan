import { useState } from "react";
import type { TaskSummary } from "../types";
import { formatRhTaskCommand } from "../utils";
import { TaskStatusBadge, TaskProgressBar } from "../sharedComponents";
import { TaskContextMenu } from "./TaskContextMenu";

// TaskBucket — renders a group of tasks with the same status (Todo/Active/Done)

export function TaskBucket({
  title,
  tasks,
  epicId,
  selectedTaskPath,
  onOpenTask,
  onOpenTaskArtifact,
  onRevealTask,
  onCopyTaskCommand,
}: {
  title: string;
  tasks: TaskSummary[];
  epicId: string;
  selectedTaskPath: string | null;
  onOpenTask: (task: TaskSummary) => void;
  onOpenTaskArtifact: (task: TaskSummary, fileName: string) => void;
  onRevealTask: (taskPath: string) => void;
  onCopyTaskCommand: (command: string) => void;
}) {
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; command: string } | null>(
    null,
  );

  if (tasks.length === 0) {
    return null;
  }

  return (
    <li>
      <div className="task-bucket-label">{title}</div>
      <ul className="tree-list nested">
        {tasks.map((task) => {
          const isSelected = selectedTaskPath === task.path;

          return (
            <li key={task.path}>
              <button
                className={
                  isSelected ? "tree-button active task-button" : "tree-button task-button"
                }
                onClick={() => onOpenTask(task)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({
                    x: e.clientX,
                    y: e.clientY,
                    command: formatRhTaskCommand(epicId, task.id),
                  });
                }}
              >
                <span className="task-button-main">
                  <span className="task-title-row">
                    {task.id} — {task.slug}
                    {task.lock ? (
                      <span
                        className="task-lock-indicator"
                        title={`Locked by ${task.lock.owner} since ${new Date(task.lock.started).toLocaleString()}`}
                        aria-label={`Locked by ${task.lock.owner}`}
                      >
                        🔒
                      </span>
                    ) : null}
                  </span>
                  <TaskStatusBadge task={task} />
                </span>
                <span className="task-button-meta">
                  <span className="tree-meta">{task.latestVersion ?? "no version"}</span>
                  <TaskProgressBar task={task} />
                  <span className="tree-meta task-progress-label">
                    {task.progressPercent ?? 0}%
                  </span>
                </span>
                {isSelected ? (
                  <span className="task-inline-actions">
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "checklist.md");
                      }}
                    >
                      📋 Checklist
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "plan.md");
                      }}
                    >
                      🗺 Plan
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenTaskArtifact(task, "trace.md");
                      }}
                    >
                      🧭 Trace
                    </span>
                    <span
                      className="task-inline-link"
                      onClick={(event) => {
                        event.stopPropagation();
                        onRevealTask(task.path);
                      }}
                    >
                      📁 Reveal
                    </span>
                  </span>
                ) : null}
              </button>
            </li>
          );
        })}
      </ul>
      {contextMenu ? (
        <TaskContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          command={contextMenu.command}
          onCopy={() => onCopyTaskCommand(contextMenu.command)}
          onClose={() => setContextMenu(null)}
        />
      ) : null}
    </li>
  );
}
