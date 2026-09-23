import type { FileSearchResult } from "../../../types";
import { dirnamePath } from "../../../parsers/path-helpers";
import { EmptyState } from "../../../sharedComponents";
import { useFileContextMenu } from "../hooks/useFileContextMenu";
import { FileContextMenu, type FileContextMenuHandlers } from "./FileContextMenu";

export function FileSearchResults({
  query,
  results,
  isSearching,
  onOpenFile,
  fileContextMenuHandlers,
}: {
  query: string;
  results: FileSearchResult[];
  isSearching: boolean;
  onOpenFile: (path: string) => void;
  fileContextMenuHandlers?: FileContextMenuHandlers;
}) {
  const { contextMenu, openFileContextMenu, closeFileContextMenu } = useFileContextMenu();
  if (isSearching) {
    return <EmptyState title="Searching files" body={`Looking for "${query.trim()}"...`} />;
  }

  if (results.length === 0) {
    return <EmptyState title="No files found" body={`No files matched "${query.trim()}".`} />;
  }

  return (
    <div className="file-search-results">
      <div className="file-search-summary">
        {results.length} result{results.length === 1 ? "" : "s"}
      </div>
      <ul className="tree-list">
        {results.map((result) => (
          <li key={result.path}>
            <button
              className="tree-button file-search-result"
              onClick={() => onOpenFile(result.path)}
              onContextMenu={(event) => {
                if (!fileContextMenuHandlers) {
                  return;
                }
                event.preventDefault();
                event.stopPropagation();
                openFileContextMenu({
                  x: event.clientX,
                  y: event.clientY,
                  createParentPath: dirnamePath(result.path),
                  deleteParentPath: dirnamePath(result.path),
                  targetPath: result.path,
                  targetKind: "file",
                });
              }}
            >
              <span className="tree-node-label">
                <span className="tree-node-icon file-node-icon">📄</span>
                <span className="tree-node-name">{result.name}</span>
              </span>
              <span className="tree-meta file-search-path">{result.relativePath}</span>
            </button>
          </li>
        ))}
      </ul>
      {contextMenu && fileContextMenuHandlers ? (
        <FileContextMenu
          menu={contextMenu}
          handlers={fileContextMenuHandlers}
          onClose={closeFileContextMenu}
        />
      ) : null}
    </div>
  );
}
