import type { TaskSessionsState } from "../hooks/useTaskSessions";
import { projectTaskSessions } from "../model/taskDetailPresentation";

export function TaskSessionSection({
  result,
  showReviewed,
}: {
  result: TaskSessionsState;
  showReviewed: boolean;
}) {
  const details = result.status === "ready" ? projectTaskSessions(result.facts) : null;

  return (
    <section className="kanban-task-sessions" aria-label="Task sessions">
      <h4>Sessions</h4>
      {result.status === "loading" && <p role="status">Loading sessions…</p>}
      {result.status === "unavailable" && (
        <p role="status">Sessions unavailable: {result.reason}</p>
      )}
      {details && (
        <>
          <dl className="kanban-task-sessions-summary">
            <div>
              <dt>Total</dt>
              <dd>
                {details.rows.length > 0 && `${details.totalTurns} · `}
                <span title="Working time of all sessions added together; waiting for replies is not counted.">
                  {details.totalWorkingTime}
                </span>
                {" · "}
                <span>{details.totalCost}</span>
              </dd>
            </div>
            {showReviewed && (
              <div>
                <dt>Reviewed</dt>
                <dd>{details.reviewed}</dd>
              </div>
            )}
            <div>
              <dt>Extra fixes</dt>
              <dd>{details.extraFixes}</dd>
            </div>
          </dl>
          {details.rows.length ? (
            <ul role="list" aria-label="Sessions by model, turns, working time and cost">
              {details.rows.map(({ kind, model, turns, workingTime, cost }, index) => {
                const modelStart = model.indexOf("/") + 1;
                return (
                  <li key={index}>
                    <span>{kind}</span>
                    <span title={model}>
                      {modelStart > 0 && (
                        <span className="kanban-task-session-provider">
                          {model.slice(0, modelStart)}
                        </span>
                      )}
                      {model.slice(modelStart)}
                    </span>
                    <span>
                      {turns} · {workingTime} · {cost}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>No sessions recorded.</p>
          )}
        </>
      )}
    </section>
  );
}
