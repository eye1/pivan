import { useAppSelector } from "../../../store/hooks";
import { readableAnswers, type QuestionnaireDraftsByInstance } from "../domain/questionnaire";
import { PiTextBody, type PiMarkdownLinkHandler } from "./PiMarkdown";

export function WatcherWaitingNotice({
  active,
  sessionId,
  openForm,
  drafts,
  onClearDraft,
  onTake,
  onOpenMarkdownLink,
}: {
  active: boolean;
  sessionId: string;
  openForm: boolean;
  drafts?: QuestionnaireDraftsByInstance;
  onClearDraft?: (instanceKey: string) => void;
  onTake: () => void;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
}) {
  const watcher = useAppSelector((state) => state.piRpc.sessions[sessionId]?.watcherWaiting);
  const answer = useAppSelector((state) => state.piRpc.sessions[sessionId]?.watcherWaitingText);
  if (!active || !watcher) return null;
  const use = () => {
    onTake();
    for (const key of Object.keys(drafts ?? {})) onClearDraft?.(key);
  };
  const [by, their] =
    watcher === "duty" ? ["Duty", "Duty's"] : ["the coordinator", "the coordinator's"];
  return (
    <div className="pi-watcher-waiting" role="status">
      <div className="pi-watcher-waiting-content">
        <strong>{`${their[0].toUpperCase()}${their.slice(1)} answer is waiting.`}</strong>{" "}
        {openForm
          ? `Send yours to drop it, or use ${their} and clear your form.`
          : `Send your message to drop it, or let ${by} answer now.`}
        {answer && (
          <div
            className="pi-watcher-waiting-answer"
            role="region"
            aria-label={`${their[0].toUpperCase()}${their.slice(1)} waiting answer`}
            tabIndex={0}
          >
            <PiTextBody
              text={readableAnswers(answer, { showHeading: false })}
              renderMarkdown
              nestedLists
              onOpenMarkdownLink={onOpenMarkdownLink}
            />
          </div>
        )}
      </div>
      <button type="button" className="secondary-button compact-button" onClick={use}>
        {`Use ${their} answer`}
      </button>
    </div>
  );
}
