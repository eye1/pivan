import type { GitChangedFile } from "./types";

// ---------------------------------------------------------------------------
// DiffFileListItem — rendered inside the sidebar's diff view
// ---------------------------------------------------------------------------

export function DiffFileListItem({
  file,
  selectedDiffPath,
  onOpenDiff,
}: {
  file: GitChangedFile;
  selectedDiffPath: string | null;
  onOpenDiff: (file: GitChangedFile) => void;
}) {
  return (
    <li>
      <button
        type="button"
        className={selectedDiffPath === file.path ? "tree-button active task-button diff-file-row" : "tree-button task-button diff-file-row"}
        onClick={() => onOpenDiff(file)}
      >
        <span className="task-button-main">
          <span className="tree-node-label">{file.repoRelativePath}</span>
          <span className="tree-meta">{file.status}</span>
        </span>
      </button>
    </li>
  );
}
