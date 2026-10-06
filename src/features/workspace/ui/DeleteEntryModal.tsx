import { useEffect, useRef } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import {
  deleteEntryRequestSet,
  removeWorktreeRequestSet,
  userWorktreeLossConfirmed,
} from "../state/modalSlice";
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
    // Keep the editor inert while this operation's loss confirmation is visible.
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
        Repository: <strong>{request.result?.repository || request.checkout.repository}</strong>
      </p>
      <p className="modal-copy">
        Branch: <code>{request.result?.branch || "Not yet verified"}</code>
      </p>
      <p className="modal-copy">
        <code>{request.checkout.path}</code>
      </p>
      <p className="modal-copy danger-copy">
        Permanently deletes modified and untracked files in this worktree, even if a task or session
        is still using it. Running work may be disrupted; processes are not stopped and may recreate
        files. This cannot be undone. Branch refs, task documents and scratch stay intact;
        detached-only commits may become unreachable. Open editor buffers are kept read-only for
        copying elsewhere, not automatically saved or discarded.
      </p>
      <p className="modal-copy" role="status">
        {request.busy
          ? "Verifying worktree identity / applying confirmed operation…"
          : request.result?.reason}
      </p>
      {request.error ? (
        <p className="modal-copy danger-copy" role="alert">
          {request.error}
        </p>
      ) : null}
      {!removed ? (
        <label className="modal-copy danger-copy">
          <input
            type="checkbox"
            checked={!!request.confirmedToken && request.confirmedToken === request.result?.token}
            disabled={request.busy || !!request.error || request.result?.state !== "eligible"}
            onChange={(event) => dispatch(userWorktreeLossConfirmed(event.target.checked))}
          />
          I accept permanent file loss and disruption of running work for this exact worktree.
        </label>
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
            disabled={
              request.busy ||
              !!request.error ||
              request.result?.state !== "eligible" ||
              !request.confirmedToken ||
              request.confirmedToken !== request.result.token
            }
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
