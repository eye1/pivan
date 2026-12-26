import { useContext } from "react";
import { PiSessionShellContext } from "../../session-launch/hooks/usePiSessionShell";
import { useRecordedSessionResume } from "../../session-launch/hooks/useRecordedSessionResume";

const NO_TABS: never[] = [];
const NO_OPEN = () => null;

export function AiSessionResume({
  sessionPath,
  sessionName,
  reasonId,
}: {
  sessionPath: string | null | undefined;
  sessionName: string | null | undefined;
  reasonId: string;
}) {
  const shell = useContext(PiSessionShellContext);
  const resume = useRecordedSessionResume(
    sessionPath,
    { tabs: shell?.tabs ?? NO_TABS, openPiSession: shell?.openPiSession ?? NO_OPEN },
    sessionName,
  );
  if (!shell) return null;
  const unavailable = resume.status === "unavailable";
  return (
    <span className="kanban-ai-session-resume">
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={unavailable}
        aria-describedby={unavailable ? reasonId : undefined}
        onClick={unavailable ? undefined : resume.resume}
      >
        Resume
      </button>
      {(unavailable || resume.error) && (
        <span className="kanban-ai-session-feedback">
          {unavailable && (
            <small className="kanban-branch-muted" id={reasonId}>
              {resume.reason}
            </small>
          )}
          {resume.error && (
            <small className="kanban-error-text" role="alert">
              {resume.error}
            </small>
          )}
        </span>
      )}
    </span>
  );
}
