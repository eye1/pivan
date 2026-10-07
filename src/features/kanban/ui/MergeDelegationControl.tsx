import type { KanbanRemoteCiRequest } from "../../../shared/kanban";
import { useMergeDelegation } from "../hooks/useMergeDelegation";

export function MergeDelegationControl({
  taskPath,
  request,
}: {
  taskPath: string;
  request: KanbanRemoteCiRequest;
}) {
  const { inspection, pending, message, act } = useMergeDelegation(taskPath, request);
  return (
    <div role="group" aria-label="Exact unattended merge control">
      <p>
        Pivan may merge only this exact PR/head/base under your revocable delegation. A3, CI
        observations and task completion do not grant it.
      </p>
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={pending}
        onClick={() => void act("inspect")}
      >
        Inspect queued merge
      </button>
      {inspection ? (
        <>
          <p>
            {inspection.repository.owner}/{inspection.repository.name} PR #
            {inspection.pullRequest.number} · head {inspection.headSha} →{" "}
            {inspection.baseBranch ?? "unknown base"} · generation {inspection.generation} ·{" "}
            {inspection.state}
          </p>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={
              pending ||
              !inspection.baseBranch ||
              inspection.inFlight ||
              inspection.state === "merged" ||
              inspection.state === "granted"
            }
            onClick={() => void act("grant")}
          >
            Delegate this exact merge
          </button>
          <button
            type="button"
            className="secondary-button compact-button"
            disabled={
              pending ||
              inspection.state === "not-granted" ||
              inspection.state === "revoked" ||
              inspection.state === "merged"
            }
            onClick={() => void act("revoke")}
          >
            Revoke this merge
          </button>
        </>
      ) : null}
      {message ? <p role="status">{message}</p> : null}
    </div>
  );
}
