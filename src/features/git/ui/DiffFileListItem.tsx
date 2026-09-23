import type { MouseEvent as ReactMouseEvent } from "react";
import type { GitChangedFile } from "../../../shared/git";
import { splitFilePath } from "../../../parsers/path-helpers";

// DiffFileListItem — rendered inside the sidebar's diff view.
// Shows filename prominently with directory path in smaller/subtler font.
// T092: onOpenFile replaced with onRevealFile — reveals file in the project file tree (like task/epic reveal).

export function DiffFileListItem({
  file,
  selectedDiffPath,
  onOpenDiff,
  onRevealFile,
  onOpenContextMenu,
}: {
  file: GitChangedFile;
  selectedDiffPath: string | null;
  onOpenDiff: (file: GitChangedFile) => void;
  onRevealFile?: (file: GitChangedFile) => void;
  onOpenContextMenu?: (file: GitChangedFile, event: ReactMouseEvent<HTMLButtonElement>) => void;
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
        onContextMenu={(event) => {
          if (!onOpenContextMenu) {
            return;
          }
          event.preventDefault();
          event.stopPropagation();
          onOpenContextMenu(file, event);
        }}
      >
        <span className="task-button-main">
          <span className="tree-node-label diff-file-label">
            <span className="diff-file-filename">{filename}</span>
            {dir ? <span className="diff-file-dir">{dir}</span> : null}
          </span>
          <span className="tree-meta">{file.status}</span>
          {onRevealFile ? (
            <span
              className="diff-file-open-icon"
              onClick={(e) => {
                e.stopPropagation();
                onRevealFile(file);
              }}
              title="Reveal in file tree"
              role="button"
              tabIndex={0}
              aria-label={`Reveal ${file.repoRelativePath} in file tree`}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.stopPropagation();
                  onRevealFile(file);
                }
              }}
            >
              <svg
                viewBox="0 0 14 14"
                width="11"
                height="11"
                aria-hidden="true"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M2 3.5v8a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-5a1 1 0 0 0-1-1H7L6 4.5H3a1 1 0 0 0-1 1z" />
                <path d="M9.5 7 7 9.5 4.5 7" fill="none" />
                <path d="M7 4.5v5" />
              </svg>
            </span>
          ) : null}
        </span>
      </button>
    </li>
  );
}
