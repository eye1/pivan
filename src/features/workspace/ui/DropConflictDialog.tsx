import { useLayoutEffect, useRef } from "react";
import type { DropPrompt } from "../hooks/useWorkspaceFileImport";

export function DropConflictDialog({ prompt }: { prompt: DropPrompt }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const skip = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const modal = dialog.current;
    if (modal && !modal.open) modal.showModal();
    skip.current?.focus();
  }, [prompt]);
  return (
    <dialog
      ref={dialog}
      className="modal-card drop-conflict-dialog"
      aria-labelledby="drop-conflict-title"
      aria-describedby="drop-conflict-item drop-conflict-consequence"
      onCancel={(event) => {
        event.preventDefault();
        prompt.choose("skip");
      }}
      onClose={() => prompt.choose("skip")}
    >
      <div className="hero-title modal-title" id="drop-conflict-title">
        Name conflict
      </div>
      <p className="modal-copy" id="drop-conflict-item">
        <strong>{prompt.name}</strong> already exists in <strong>{prompt.folder}</strong>.
      </p>
      <p className="modal-copy" id="drop-conflict-consequence">
        Replace moves the existing item to the Trash.
      </p>
      <div className="artifact-actions modal-actions">
        <button
          ref={skip}
          className="secondary-button compact-button"
          onClick={() => prompt.choose("skip")}
        >
          Skip
        </button>
        <button
          className="secondary-button compact-button"
          onClick={() => prompt.choose("keepBoth")}
        >
          Keep both
        </button>
        <button
          className="secondary-button compact-button danger-button"
          onClick={() => prompt.choose("replace")}
        >
          Replace
        </button>
      </div>
    </dialog>
  );
}
