import { useTaskSessions } from "../hooks/useTaskSessions";
import { projectTaskSessions } from "../model/taskDetailPresentation";

export function TaskSessionSection({ taskPath }: { taskPath: string }) {
  const result = useTaskSessions(taskPath);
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
              <dd>{details.total}</dd>
            </div>
            <div>
              <dt>Reviewed</dt>
              <dd>{details.reviewed}</dd>
            </div>
            <div>
              <dt>Extra fixes</dt>
              <dd>{details.extraFixes}</dd>
            </div>
          </dl>
          {details.rows.length ? (
            <ul role="list" aria-label="Sessions by model and cost">
              {details.rows.map(({ kind, model, cost }, index) => (
                <li key={index}>
                  <span>{kind}</span>
                  <span>{model}</span>
                  <span>{cost}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p>No sessions recorded.</p>
          )}
        </>
      )}
    </section>
  );
}
