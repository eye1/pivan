import type { CreateSessionIntake } from "../../../store/slices/harnessSlice";
import { TaskCockpitBrief } from "./TaskCockpitBrief";

export function TaskCockpitCreateRequest({ intake }: { intake: CreateSessionIntake }) {
  const type = `Type: ${intake.taskTypeLabel}`;
  if (!intake.delegated) {
    return (
      <TaskCockpitBrief label="Create request">
        {`${type}\n\n${intake.idea || "No rough idea was given."}`}
      </TaskCockpitBrief>
    );
  }
  return (
    <TaskCockpitBrief label="Create request" scrollable>
      <div>{type}</div>
      {intake.delegated.brief ? (
        <div className="task-cockpit-create-request-brief">{intake.delegated.brief}</div>
      ) : null}
      <details className="task-cockpit-create-request-details">
        <summary>Details</summary>
        <div>{intake.idea}</div>
      </details>
    </TaskCockpitBrief>
  );
}
