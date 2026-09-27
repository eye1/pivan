import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { deleteEntryRequestSet, removeWorktreeRequestSet } from "../state/modalSlice";
import { deleteEntry, worktreeRemoval } from "../../../app/commands/fileEntryThunks";
import type { RootState } from "../../../store/store";

export function DeleteEntryModal() {
  return (
    <>
      <EntryDeleteModal />
      <WorktreeRemovalModal />
    </>
  );
}

function WorktreeRemovalModal() {
  const dispatch = useAppDispatch();
  const request = useAppSelector((s) => s.modal.removeWorktreeRequest);
  const dialog = useRef<HTMLDialogElement>(null);
  const id = request?.id;
  useEffect(() => {
    if (!id) return;
    // A native modal dialog makes the editor inert during async admission/removal;
    // no new keystrokes can race the last dirty-buffer check.
    dialog.current?.showModal();
    void dispatch(worktreeRemoval("inspect"));
  }, [dispatch, id]);
  if (!request) return null;
  const close = () => dispatch(removeWorktreeRequestSet(null));
  const removed = request.result?.state === "removed";
  return (
    <dialog
      ref={dialog}
      className="modal-card worktree-removal-dialog"
      aria-labelledby="worktree-removal-title"
      onCancel={(event) => {
        event.preventDefault();
        if (!request.busy) close();
      }}
    >
      <div className="hero-title modal-title" id="worktree-removal-title">
        Remove worktree?
      </div>
      <p className="modal-copy">
        Repository: <strong>{request.checkout.repository}</strong>
      </p>
      <p className="modal-copy">
        Branch: <code>{request.result?.branch || "Not yet verified"}</code>
      </p>
      <p className="modal-copy">
        <code>{request.checkout.path}</code>
      </p>
      <p className="modal-copy danger-copy">
        Removes only this Git worktree. Local and remote branches, task documents and scratch
        evidence stay intact.
      </p>
      <p className="modal-copy" role="status">
        {request.busy ? "Checking current safety and Git delivery…" : request.result?.reason}
      </p>
      {request.error ? (
        <p className="modal-copy danger-copy" role="alert">
          {request.error}
        </p>
      ) : null}
      <div className="artifact-actions modal-actions">
        <button className="secondary-button compact-button" disabled={request.busy} onClick={close}>
          {removed ? "Close" : "Cancel"}
        </button>
        {!removed ? (
          <button
            className="secondary-button compact-button"
            disabled={request.busy}
            onClick={() => void dispatch(worktreeRemoval("inspect"))}
          >
            Recheck
          </button>
        ) : null}
        {!removed ? (
          <button
            className="secondary-button compact-button danger-button"
            disabled={request.busy || !!request.error || request.result?.state !== "eligible"}
            onClick={() => void dispatch(worktreeRemoval("remove"))}
          >
            Remove worktree
          </button>
        ) : null}
      </div>
    </dialog>
  );
}

function EntryDeleteModal() {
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
