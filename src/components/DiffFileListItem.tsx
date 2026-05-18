import type { GitChangedFile } from "../types";
import { splitFilePath } from "../parsers/path-helpers";

// DiffFileListItem — rendered inside the sidebar's diff view.
// Shows filename prominently with directory path in smaller/subtler font.

export function DiffFileListItem({
  file,
  selectedDiffPath,
  onOpenDiff,
  onOpenFile,
}: {
  file: GitChangedFile;
  selectedDiffPath: string | null;
  onOpenDiff: (file: GitChangedFile) => void;
  onOpenFile?: (file: GitChangedFile) => void;
}) {
  const { dir, filename } = splitFilePath(file.repoRelativePath);

  return (
    <li className="diff-file-list-item">
      <button
        type="button"
        className={
          selectedDiffPath === file.path
            ? "tree-button active task-button diff-file-row"
            : "tree-button task-button diff-file-row"
        }
        onClick={() => onOpenDiff(file)}
      >
        <span className="task-button-main">
          <span className="tree-node-label diff-file-label">
            <span className="diff-file-filename">{filename}</span>
            {dir ? <span className="diff-file-dir">{dir}</span> : null}
          </span>
          <span className="tree-meta">{file.status}</span>
          {onOpenFile ? (
            <span
              className="diff-file-open-icon"
              onClick={(e) => {
                e.stopPropagation();
                onOpenFile(file);
              }}
              title="Open file"
              role="button"
              tabIndex={0}
              aria-label={`Open ${file.repoRelativePath}`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  onOpenFile(file);
                }
              }}
            >
              <svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true" fill="none"
                stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 4.5v7a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H7l-1-2H3a1 1 0 0 0-1 1z" />
              </svg>
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}
