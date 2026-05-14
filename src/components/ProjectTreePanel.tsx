import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { Tree, type NodeApi, type TreeApi } from "react-arborist";
import type { FileSearchResult, ProjectTreeNode } from "../types";
import { dirnamePath } from "../parsers";
import { EmptyState } from "../sharedComponents";
import { workspaceRelativePath } from "../utils";
import { useResolveGitHubUrl } from "../hooks/useResolveGitHubUrl";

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

type ProjectTreePanelProps = {
  treeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  data: ProjectTreeNode[];
  rootPath: string;
  expandedPaths: string[];
  loadingDirectories: string[];
  onToggleDirectory: (path: string, isOpen: boolean) => Promise<void>;
  onOpenFile: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => void;
  projectSelectedPath: string | null;
};

function ProjectTreeNodeRow({
  node,
  style,
  dragHandle,
  loadingDirectories,
  onOpenFile,
  onToggleDirectory,
  onOpenCreateMenu,
}: {
  node: NodeApi<ProjectTreeNode>;
  style: CSSProperties;
  dragHandle?: (el: HTMLDivElement | null) => void;
  loadingDirectories: string[];
  onOpenFile: (path: string) => Promise<void>;
  onToggleDirectory: (path: string, isOpen: boolean) => Promise<void>;
  onOpenCreateMenu: (
    menu: {
      createParentPath: string;
      deleteParentPath: string;
      targetPath: string;
      targetKind: "file" | "directory";
    },
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => void;
}) {
  const isLoading = loadingDirectories.includes(node.data.path);

  return (
    <div style={style} ref={dragHandle}>
      <button
        className={[
          "tree-button",
          "arborist-node-button",
          node.data.isDirectory ? "directory-node-button" : "file-node-button",
          node.isSelected ? "active" : "",
        ]
          .filter(Boolean)
          .join(" ")}
        onClick={(event) => {
          if (node.data.isDirectory) {
            event.stopPropagation();
            // Dispatch directly to Redux — never go through react-arborist's
            // internal toggle. Redux is the single source of truth for
            // expandedPaths; react-arborist is a controlled view.
            void onToggleDirectory(node.data.path, !node.isOpen);
            return;
          }
          void onOpenFile(node.data.path);
        }}
        onContextMenu={(event) =>
          onOpenCreateMenu(
            {
              createParentPath: node.data.isDirectory
                ? node.data.path
                : dirnamePath(node.data.path),
              deleteParentPath: dirnamePath(node.data.path),
              targetPath: node.data.path,
              targetKind: node.data.isDirectory ? "directory" : "file",
            },
            event,
          )
        }
      >
        <span className="tree-node-label">
          <span
            className={
              node.data.isDirectory
                ? "tree-node-icon directory-node-icon"
                : "tree-node-icon file-node-icon"
            }
          >
            {node.data.isDirectory ? "📁" : "📄"}
          </span>
          <span className="tree-node-name">{node.data.name}</span>
        </span>
        {isLoading ? (
          <span className="tree-meta tree-kind-badge directory-kind-badge">loading</span>
        ) : null}
      </button>
    </div>
  );
}

export function ProjectTreePanel({
  treeRef,
  data,
  rootPath,
  expandedPaths,
  loadingDirectories,
  onToggleDirectory,
  onOpenFile,
  onCreateDirectory,
  onCreateMarkdownFile,
  onCreateTextFile,
  onDeleteEntry,
  projectSelectedPath,
}: ProjectTreePanelProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 280, height: 320 });
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
    githubUrl: string | null;
    isResolvingGitHubUrl: boolean;
  } | null>(null);
  const { resolve: resolveGitHubUrlForPath } = useResolveGitHubUrl();

  function openContextMenu(menu: {
    x: number;
    y: number;
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
  }) {
    setContextMenu({ ...menu, githubUrl: null, isResolvingGitHubUrl: true });
    void resolveGitHubUrlForPath(menu.targetPath).then((githubUrl) => {
      setContextMenu((current) => {
        if (!current || current.targetPath !== menu.targetPath) {
          return current;
        }
        return { ...current, githubUrl: githubUrl ?? null, isResolvingGitHubUrl: false };
      });
    });
  }

  useEffect(() => {
    const container = containerRef.current;
    if (!container) {
      return;
    }

    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) {
        return;
      }
      setSize({
        width: Math.max(180, Math.floor(entry.contentRect.width)),
        height: Math.max(180, Math.floor(entry.contentRect.height)),
      });
    });

    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  // One-way sync: Redux → react-arborist.
  // Three signals synced here: expandedPaths (via open/close diff),
  // projectSelectedPath (via select), and both user + programmatic
  // state changes go through Redux only. This is the ONLY path from
  // Redux to the tree — treeRef never leaves this component.
  const prevExpandedRef = useRef<string[]>([]);
  const prevSelectedRef = useRef<string | null>(null);
  useEffect(() => {
    const prevSet = new Set(prevExpandedRef.current);
    const newSet = new Set(expandedPaths);

    // Close nodes removed from expandedPaths
    prevExpandedRef.current.forEach((path) => {
      if (!newSet.has(path)) {
        treeRef.current?.close(path);
      }
    });

    // Open nodes added to expandedPaths
    expandedPaths.forEach((path) => {
      if (!prevSet.has(path)) {
        treeRef.current?.open(path);
      }
    });

    prevExpandedRef.current = expandedPaths;

    // Sync project selection (reveal, file creation)
    if (projectSelectedPath !== prevSelectedRef.current) {
      if (projectSelectedPath) {
        treeRef.current?.select(projectSelectedPath, { focus: false });
      }
      prevSelectedRef.current = projectSelectedPath;
    }
  }, [expandedPaths, projectSelectedPath, treeRef]);

  useEffect(() => {
    if (!contextMenu) {
      return;
    }

    const close = () => setContextMenu(null);
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
      }
    };

    window.addEventListener("click", close);
    window.addEventListener("contextmenu", close);
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("contextmenu", close);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [contextMenu]);

  return (
    <div
      ref={containerRef}
      className="project-tree-panel"
      onContextMenu={(event) => {
        event.preventDefault();
        openContextMenu({
          x: event.clientX,
          y: event.clientY,
          createParentPath: rootPath,
          deleteParentPath: rootPath,
          targetPath: rootPath,
          targetKind: "directory",
        });
      }}
    >
      <Tree<ProjectTreeNode>
        ref={treeRef}
        data={data}
        width={size.width}
        height={size.height}
        rowHeight={28}
        indent={18}
        paddingTop={2}
        paddingBottom={2}
        overscanCount={6}
        selection={projectSelectedPath ?? undefined}
        idAccessor="id"
        childrenAccessor="children"
        disableDrag
        disableDrop
        disableEdit
        openByDefault={false}
        className="project-arborist"
        rowClassName="project-arborist-row"
      >
        {(props) => (
          <ProjectTreeNodeRow
            {...props}
            loadingDirectories={loadingDirectories}
            onOpenFile={onOpenFile}
            onToggleDirectory={onToggleDirectory}
            onOpenCreateMenu={(menu, event) => {
              event.preventDefault();
              event.stopPropagation();
              openContextMenu({ x: event.clientX, y: event.clientY, ...menu });
            }}
          />
        )}
      </Tree>
      {contextMenu ? (
        <div
          className="project-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(event) => event.stopPropagation()}
        >
          <button
            className="project-context-menu-item"
            onClick={() => {
              onCreateDirectory(contextMenu.createParentPath);
              setContextMenu(null);
            }}
          >
            New folder
          </button>
          <button
            className="project-context-menu-item"
            onClick={() => {
              onCreateMarkdownFile(contextMenu.createParentPath);
              setContextMenu(null);
            }}
          >
            New .md file
          </button>
          <button
            className="project-context-menu-item"
            onClick={() => {
              onCreateTextFile(contextMenu.createParentPath);
              setContextMenu(null);
            }}
          >
            New .txt file
          </button>
          <button
            className="project-context-menu-item"
            onClick={() => {
              void navigator.clipboard.writeText(
                workspaceRelativePath(contextMenu.targetPath, rootPath),
              );
              setContextMenu(null);
            }}
          >
            Copy file path
          </button>
          <button
            className="project-context-menu-item"
            disabled={contextMenu.isResolvingGitHubUrl || !contextMenu.githubUrl}
            onClick={() => {
              if (!contextMenu.githubUrl) {
                return;
              }
              void navigator.clipboard.writeText(contextMenu.githubUrl);
              setContextMenu(null);
            }}
          >
            {contextMenu.isResolvingGitHubUrl ? "Resolving GitHub link…" : "Copy GitHub link"}
          </button>
          <button
            className="project-context-menu-item"
            disabled={contextMenu.isResolvingGitHubUrl || !contextMenu.githubUrl}
            onClick={() => {
              if (!contextMenu.githubUrl) {
                return;
              }
              void openUrl(contextMenu.githubUrl);
              setContextMenu(null);
            }}
          >
            Open GitHub link
          </button>
          {contextMenu.targetPath !== rootPath ? (
            <button
              className="project-context-menu-item danger-menu-item"
              onClick={() => {
                onDeleteEntry(
                  contextMenu.deleteParentPath,
                  contextMenu.targetPath,
                  contextMenu.targetKind,
                );
                setContextMenu(null);
              }}
            >
              {contextMenu.targetKind === "directory" ? "Delete folder" : "Delete file"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
