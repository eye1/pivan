import type { GuidedImageDraft } from "../hooks/useGuidedTaskImages";
import { GUIDED_TASK_IMAGE_LIMIT } from "../model/guidedCreateTaskIntake";

export function GuidedTaskImages({
  entries,
  disabled,
  onRemove,
}: {
  entries: readonly GuidedImageDraft[];
  disabled: boolean;
  onRemove: (id: number) => void;
}) {
  return (
    <div className="guided-task-images">
      <p className="modal-help-text">
        Paste screenshots here, with or without text (PNG, JPEG, GIF, WebP; up to 8, 50 MiB each).
        Relevant images will be saved locally in each created task's temporary input-images scratch,
        not uploaded to GitHub. Keep the creator session open until it confirms retention; copies
        expire with task scratch cleanup.
      </p>
      {entries.length >= GUIDED_TASK_IMAGE_LIMIT ? (
        <p role="status">Screenshot limit reached. Remove an image before pasting more.</p>
      ) : null}
      <ul aria-label="Task screenshots">
        {entries.map((entry) => (
          <li key={entry.id}>
            {entry.attachment ? (
              <img src={entry.attachment.previewUrl} alt={`Screenshot: ${entry.name}`} />
            ) : null}
            <span>{entry.name}</span>
            {entry.error ? (
              <span role="alert">{entry.error}</span>
            ) : !entry.attachment ? (
              <span role="status">Preparing screenshot…</span>
            ) : null}
            <button
              type="button"
              className="secondary-button"
              disabled={disabled}
              aria-label={`Remove ${entry.name}`}
              onClick={() => onRemove(entry.id)}
            >
              Remove
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
