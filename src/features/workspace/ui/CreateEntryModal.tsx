import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { createEntryRequestSet } from "../state/modalSlice";
import { createEntry } from "../../../app/commands/fileEntryThunks";
import type { RootState } from "../../../store/store";

export function CreateEntryModal() {
  const dispatch = useAppDispatch();
  const request = useAppSelector((s: RootState) => s.modal.createEntryRequest);

  if (!request) return null;

  const close = () => dispatch(createEntryRequestSet(null));

  return (
    <div className="modal-backdrop" onClick={close}>
      <div
        className="modal-card"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            void dispatch(createEntry());
          }
        }}
      >
        <div className="hero-title modal-title">
          {request.kind === "directory" ? "New folder" : `New .${request.kind} file`}
        </div>
        <input
          className="modal-input"
          autoFocus
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={request.value}
          onChange={(event) =>
            dispatch(createEntryRequestSet({ ...request, value: event.target.value }))
          }
        />
        <div className="artifact-actions modal-actions">
          <button className="secondary-button compact-button" onClick={close}>
            Cancel
          </button>
          <button
            className="secondary-button compact-button active-toggle"
            onClick={() => void dispatch(createEntry())}
          >
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
