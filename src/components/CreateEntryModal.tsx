import type { TreeApi } from "react-arborist";
import type { ProjectTreeNode } from "../types";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { createEntryRequestSet } from "../store/slices/modalSlice";
import { createEntry } from "../store/thunks/fileEntryThunks";
import type { RootState } from "../store/store";

interface CreateEntryModalProps {
  projectTreeRef: React.RefObject<TreeApi<ProjectTreeNode> | null>;
}

export function CreateEntryModal({ projectTreeRef }: CreateEntryModalProps) {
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
            void dispatch(createEntry({ projectTreeRef }));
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
            onClick={() => void dispatch(createEntry({ projectTreeRef }))}
          >
            Create
          </button>
        </div>
      </div>
    </div>
  );
}
