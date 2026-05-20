import type { FileSearchResult } from "../types";
import { EmptyState } from "../sharedComponents";

export function FileSearchResults({
  query,
  results,
  isSearching,
  onOpenFile,
}: {
  query: string;
  results: FileSearchResult[];
  isSearching: boolean;
  onOpenFile: (path: string) => void;
}) {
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
    </div>
  );
}
