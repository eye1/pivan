import type { ReactNode } from "react";
import type { TaskSessionsState } from "../hooks/useTaskSessions";
import { projectTaskSessions } from "../model/taskDetailPresentation";

export function TaskSessionSection({
  result,
  headerAction,
}: {
  result: TaskSessionsState;
  headerAction?: ReactNode;
}) {
  const details = result.status === "ready" ? projectTaskSessions(result.facts) : null;

  return (
    <section className="kanban-task-sessions" aria-label="Task sessions">
      <header className="kanban-task-sessions-header">
        <h4>Sessions</h4>
        {headerAction}
      </header>
      {result.status === "loading" && <p role="status">Loading sessions…</p>}
      {result.status === "unavailable" && (
        <p role="status">Sessions unavailable: {result.reason}</p>
      )}
      {details &&
        (details.rows.length ? (
          <ul role="list" aria-label="Sessions by model, turns, working time and cost">
            {details.rows.map(({ kind, model, turns, workingTime, cost }, index) => {
              const modelStart = model.indexOf("/") + 1;
              return (
                <li key={index}>
                  <span>{kind}</span>{" "}
                  <span title={model}>
                    {modelStart > 0 && (
                      <span className="kanban-task-session-provider">
                        {model.slice(0, modelStart)}
                      </span>
                    )}
                    {model.slice(modelStart)}
                  </span>{" "}
                  <span>{turns}</span> <span>{workingTime}</span> <span>{cost}</span>
                </li>
              );
            })}
            <li className="kanban-task-sessions-total">
              <span>Total</span> <span>{details.totalTurns}</span>{" "}
              <span title="Working time of all sessions added together; waiting for replies is not counted.">
                {details.totalWorkingTime}
              </span>{" "}
              <span>{details.totalCost}</span>
            </li>
          </ul>
        ) : (
          <p>No sessions recorded.</p>
        ))}
    </section>
  );
}
