import {
  memo,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type RefObject,
} from "react";
import { Tree, type NodeApi, type TreeApi } from "react-arborist";
import type { ProjectTreeNode } from "../../../types";
import { dirnamePath } from "../../../parsers/path-helpers";
import { useFileContextMenu } from "../hooks/useFileContextMenu";
import { FileContextMenu } from "./FileContextMenu";

type ProjectTreePanelProps = {
  treeRef: RefObject<TreeApi<ProjectTreeNode> | null>;
  data: ProjectTreeNode[];
  rootPath: string;
  expandedPaths: string[];
  loadingDirectories: string[];
  onToggleDirectory: (path: string, isOpen: boolean) => Promise<void>;
  onOpenFile: (path: string) => Promise<void>;
  onOpenWithSystemApp: (path: string) => Promise<void>;
  onCreateDirectory: (parentPath: string) => void;
  onCreateMarkdownFile: (parentPath: string) => void;
  onCreateTextFile: (parentPath: string) => void;
  onDeleteEntry: (parentPath: string, targetPath: string, kind: "file" | "directory") => void;
  projectSelectedPath: string | null;
  revealRevision?: number;
  protectedPaths?: string[];
  worktreePaths?: string[];
  onRemoveWorktree?: (path: string) => void;
  contextMenuDisabledPaths?: string[];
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

// Keep the lifetime observer outside the component's file-action/props scope.
function useProjectTreeSize() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 280, height: 320 });
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      setSize({
        width: Math.max(180, Math.floor(entry.contentRect.width)),
        height: Math.max(180, Math.floor(entry.contentRect.height)),
      });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  return { containerRef, size };
}

function ProjectTreePanelComponent({
  treeRef,
  data,
  rootPath,
  expandedPaths,
  loadingDirectories,
  onToggleDirectory,
  onOpenFile,
  onOpenWithSystemApp,
  onCreateDirectory,
  onCreateMarkdownFile,
  onCreateTextFile,
  onDeleteEntry,
  projectSelectedPath,
  revealRevision = 0,
  protectedPaths = [],
  worktreePaths = [],
  onRemoveWorktree,
  contextMenuDisabledPaths = [],
}: ProjectTreePanelProps) {
  const { containerRef, size } = useProjectTreeSize();
  const { contextMenu, openFileContextMenu, closeFileContextMenu } = useFileContextMenu();

  function openContextMenu(menu: {
    x: number;
    y: number;
    createParentPath: string;
    deleteParentPath: string;
    targetPath: string;
    targetKind: "file" | "directory";
    canDelete?: boolean;
  }) {
    if (contextMenuDisabledPaths.includes(menu.targetPath)) return;
    openFileContextMenu({
      ...menu,
      canDelete: menu.canDelete !== false && !protectedPaths.includes(menu.targetPath),
      canRemoveWorktree: worktreePaths.includes(menu.targetPath),
    });
  }

  // One-way sync: Redux → react-arborist.
  // Three signals synced here: expandedPaths (via open/close diff),
  // projectSelectedPath (via select), and both user + programmatic
  // state changes go through Redux only. This is the ONLY path from
  // Redux to the tree — treeRef never leaves this component.
  const prevExpandedRef = useRef<string[]>([]);
  const prevSelectedRef = useRef<string | null>(null);
  const prevRevealRevision = useRef(revealRevision);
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

    // Only a successful explicit reveal pulse reselects/scrolls an unchanged target.
    if (
      projectSelectedPath !== prevSelectedRef.current ||
      revealRevision !== prevRevealRevision.current
    ) {
      if (projectSelectedPath) {
        treeRef.current?.select(projectSelectedPath, { focus: false });
      }
      prevSelectedRef.current = projectSelectedPath;
    }
    prevRevealRevision.current = revealRevision;
  }, [expandedPaths, projectSelectedPath, revealRevision, treeRef]);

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
          canDelete: false,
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
        <FileContextMenu
          menu={contextMenu}
          handlers={{
            rootPath,
            onOpenWithSystemApp,
            onCreateDirectory,
            onCreateMarkdownFile,
            onCreateTextFile,
            onDeleteEntry,
            onRemoveWorktree,
          }}
          onClose={closeFileContextMenu}
        />
      ) : null}
    </div>
  );
}

export const ProjectTreePanel = memo(ProjectTreePanelComponent);
ProjectTreePanel.displayName = "ProjectTreePanel";
