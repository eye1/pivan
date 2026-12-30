import { useAppSelector } from "../../../store/hooks";
import type { QuestionnaireDraftsByInstance } from "../domain/questionnaire";

export function WatcherWaitingNotice({
  active,
  sessionId,
  openForm,
  drafts,
  onClearDraft,
  onTake,
}: {
  active: boolean;
  sessionId: string;
  openForm: boolean;
  drafts?: QuestionnaireDraftsByInstance;
  onClearDraft?: (instanceKey: string) => void;
  onTake: () => void;
}) {
  const watcher = useAppSelector((state) => state.piRpc.sessions[sessionId]?.watcherWaiting);
  if (!active || !watcher) return null;
  const use = () => {
    onTake();
    for (const key of Object.keys(drafts ?? {})) onClearDraft?.(key);
  };
  const [by, their] =
    watcher === "duty" ? ["Duty", "Duty's"] : ["the coordinator", "the coordinator's"];
  return (
    <div className="pi-watcher-waiting" role="status">
      <span>
        <strong>{`${their[0].toUpperCase()}${their.slice(1)} answer is waiting.`}</strong>{" "}
        {openForm
          ? `Send yours to drop it, or use ${their} and clear your form.`
          : `Send your message to drop it, or let ${by} answer now.`}
      </span>
      <button type="button" className="secondary-button compact-button" onClick={use}>
        {`Use ${their} answer`}
      </button>
    </div>
  );
}
