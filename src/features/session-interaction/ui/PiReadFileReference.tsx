import { ToolRouteIndicator } from "../../../components/ToolRouteIndicator";
import { isReadEquivalentTool } from "../../../shared/pi";
import { openFile } from "../../editor/commands";
import { useAppDispatch } from "../../../store/hooks";

export function isSuccessfulReadFile(
  toolName: string | undefined,
  isError: boolean,
  filePath: unknown,
): filePath is string {
  return (
    isReadEquivalentTool(toolName) &&
    !isError &&
    typeof filePath === "string" &&
    filePath.length > 0
  );
}

interface PiReadFileReferenceProps {
  filePath: string;
  meta?: string;
}

function ReadFileOpenButton({ filePath, inline = false }: { filePath: string; inline?: boolean }) {
  const dispatch = useAppDispatch();
  return (
    <button
      type="button"
      className={
        inline ? "pi-read-inline-open" : "secondary-button compact-button pi-read-open-button"
      }
      aria-label="Open read file"
      title={`Open read file: ${filePath}`}
      onClick={() => void dispatch(openFile({ path: filePath, source: "task-cockpit" }))}
    >
      {inline ? "Open" : "Open read file"}
    </button>
  );
}

export function PiReadFileRow({
  filePath,
  meta,
  label,
  icon = "📖",
  className = "",
  onInspect,
}: PiReadFileReferenceProps & {
  label: string;
  icon?: string;
  className?: string;
  onInspect?: () => void;
}) {
  return (
    <div className={`pi-entry-collapsible pi-read-row ${className}`}>
      <div className="pi-entry-summary pi-tool-summary pi-tool-summary-has-route">
        <span className="pi-tool-icon">{icon}</span>
        <strong>{label}</strong>
        <span className="pi-tool-detail pi-tool-detail-path" title={filePath}>
          {filePath}
        </span>
        <span className="pi-tool-meta">{meta}</span>
        <ReadFileOpenButton filePath={filePath} inline />
        <ToolRouteIndicator status="done" onInspect={onInspect} />
      </div>
    </div>
  );
}

export function PiReadFileReference({ filePath, meta }: PiReadFileReferenceProps) {
  return (
    <div className="pi-read-reference">
      <ReadFileOpenButton filePath={filePath} />
      <span className="pi-tool-detail pi-tool-detail-path">{filePath}</span>
      {meta ? <span className="pi-tool-meta">{meta}</span> : null}
    </div>
  );
}
