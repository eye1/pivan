import type { EpicSummary, TaskSummary } from "../../../types";
import {
  computeEpicProgressPercent,
  isActiveTask,
  isDoneTask,
  isOngoingEpic,
} from "../../../parsers/status-helpers";
import { joinPath } from "../../../parsers/path-helpers";
import { TaskProgressBar } from "../../../sharedComponents";
import type { DutySwitches } from "../hooks/useDutySwitches";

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
  return parts;
}

function EpicDutyControls({ epicId, duty }: { epicId: string; duty: DutySwitches }) {
  const on = duty.isOn(epicId);
  const note = duty.note(epicId);
  return (
    <div className="epic-duty-controls">
      <button
        type="button"
        className="session-state-control"
        aria-label="Duty"
        aria-pressed={on}
        title="Handles reviews and friction of finished tasks no coordinator watches."
        onClick={() => duty.toggle(epicId)}
      >
        Duty <span aria-hidden="true">{on ? "✓" : "○"}</span>
      </button>
      {on ? (
        <button
          type="button"
          className="task-inline-link"
          title="Start a duty session if there is open work."
          onClick={() => duty.startNow(epicId)}
        >
          Start now
        </button>
      ) : null}
      {note ? (
        <span className="tree-meta epic-duty-note" role="status">
          {note}
        </span>
      ) : null}
    </div>
  );
}

export function EpicTaskGroup({
  title,
  epics,
  selectedEpicId,
  headerActions,
  onToggleEpic,
  onOpenFile,
  duty,
}: {
  title: string;
  epics: EpicSummary[];
  selectedEpicId: string | null;
  headerActions?: React.ReactNode;
  onToggleEpic: (epicId: string) => void;
  onOpenFile: (path: string, source: "project" | "task-artifact" | "task-cockpit") => Promise<void>;
  duty: DutySwitches;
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
          const epicProgressPercent = computeEpicProgressPercent(epic.tasks);
          const ongoingEpic = isOngoingEpic(epic);
          const ongoingCounts = formatOngoingEpicCounts(epic.tasks);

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
                  {selectedEpicId !== epic.id && duty.isOn(epic.id) ? (
                    <span className="epic-count-tag epic-duty-tag">duty</span>
                  ) : null}
                  {ongoingEpic ? (
                    <span className="epic-count-summary">
                      {ongoingCounts.map((label) => (
                        <span className="epic-count-tag" key={label}>
                          {label}
                        </span>
                      ))}
                    </span>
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
                    <EpicDutyControls epicId={epic.id} duty={duty} />
                    <div className="epic-inline-actions">
                      <span
                        className="task-inline-link"
                        onClick={() => {
                          void onOpenFile(joinPath(epic.path, "epic.md"), "task-artifact");
                        }}
                      >
                        📘 epic.md
                      </span>
                      <button
                        type="button"
                        className="task-inline-link"
                        onClick={() => {
                          void onOpenFile(joinPath(epic.path, "notes.md"), "project");
                        }}
                      >
                        📝 notes.md
                      </button>
                      <span
                        className="task-inline-link"
                        onClick={() => {
                          void onOpenFile(joinPath(epic.path, "INDEX.md"), "task-artifact");
                        }}
                      >
                        🗂 INDEX.md
                      </span>
                    </div>
                  </li>
                </ul>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
