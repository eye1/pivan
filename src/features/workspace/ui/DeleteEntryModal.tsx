import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { deleteEntryRequestSet } from "../state/modalSlice";
import { deleteEntry } from "../../../app/commands/fileEntryThunks";
import type { RootState } from "../../../store/store";

export function DeleteEntryModal() {
  const dispatch = useAppDispatch();
  const request = useAppSelector((s: RootState) => s.modal.deleteEntryRequest);

  if (!request) return null;

  const close = () => dispatch(deleteEntryRequestSet(null));

  return (
    <div className="modal-backdrop" onClick={close}>
      <div className="modal-card" onClick={(event) => event.stopPropagation()}>
        <div className="hero-title modal-title">
          {request.kind === "directory" ? "Delete folder" : "Delete file"}
        </div>
        <p className="modal-copy">
          Delete <code>{request.targetPath.split("/").pop() ?? request.targetPath}</code>?
        </p>
        {request.kind === "directory" ? (
          <p className="modal-copy danger-copy">
            This removes the folder and everything inside it.
          </p>
        ) : null}
        <div className="artifact-actions modal-actions">
          <button className="secondary-button compact-button" onClick={close}>
            Cancel
          </button>
          <button
            className="secondary-button compact-button danger-button"
            onClick={() => void dispatch(deleteEntry())}
          >
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
