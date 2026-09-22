import { openFile } from "../../../store/thunks/tabsThunks";
import { useAppDispatch } from "../../../store/hooks";

interface PiReadFileReferenceProps {
  filePath: string;
  meta?: string;
}

export function PiReadFileReference({ filePath, meta }: PiReadFileReferenceProps) {
  const dispatch = useAppDispatch();

  return (
    <div className="pi-read-reference">
      <button
        type="button"
        className="secondary-button compact-button pi-read-open-button"
        onClick={() => void dispatch(openFile({ path: filePath, source: "task-cockpit" }))}
      >
        Open read file
      </button>
      <span className="pi-tool-detail pi-tool-detail-path">{filePath}</span>
      {meta ? <span className="pi-tool-meta">{meta}</span> : null}
    </div>
  );
}
