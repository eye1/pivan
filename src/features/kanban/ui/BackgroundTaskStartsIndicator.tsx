import { CopyableStatusTooltip } from "../../../components/CopyableStatusTooltip";
import { useAppSelector } from "../../../store/hooks";
import { selectBackgroundTaskJobs } from "../state/backgroundTaskJobsSlice";
import "./BackgroundTaskStartsIndicator.css";

export function BackgroundTaskStartsIndicator() {
  const jobs = useAppSelector(selectBackgroundTaskJobs);
  if (!jobs.length) return null;

  const hint = `${jobs.length} background task start${jobs.length === 1 ? "" : "s"}`;
  return (
    <CopyableStatusTooltip
      hint={hint}
      tooltip={jobs.map(({ label }) => label).join("\n")}
      surfaceClassName="background-task-starts-tooltip"
      passive
    >
      <span className="background-task-starts" role="status" aria-label={hint}>
        <svg
          className="background-task-starts-spinner"
          viewBox="0 0 16 16"
          width="13"
          height="13"
          aria-hidden="true"
        >
          <path
            d="M8 2a6 6 0 1 1-6 6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
        </svg>
        {jobs.length}
      </span>
    </CopyableStatusTooltip>
  );
}
