import { resolveMarkdownLinkTarget } from "../../lib/markdownLinks";
import { useAppDispatch, useAppSelector } from "../../store/hooks";
import { openFile } from "../../store/thunks/tabsThunks";

/** Recorded evidence targets are not necessarily artifacts of the displayed task. */
export function KanbanTaskBacklink({ taskPath, href }: { taskPath: string; href: string }) {
  const dispatch = useAppDispatch();
  const workspaceRoot = useAppSelector((state) => state.workspace.summary?.root);
  const workspaceRelative = href.trim().startsWith("epics/");
  const basePath =
    workspaceRelative && workspaceRoot ? `${workspaceRoot}/README.md` : `${taskPath}/kanban.json`;
  const target = resolveMarkdownLinkTarget(basePath, href);

  if (href === "—") return null;
  if (
    target.type === "ignore" ||
    target.type === "unsupported" ||
    (workspaceRelative && !workspaceRoot)
  ) {
    return <span title="Task link target is unavailable or unsupported"> · task link {href}</span>;
  }

  return (
    <span className="kanban-task-backlink">
      {" · task link "}
      <a
        className="kanban-pr-link"
        href={target.type === "external" ? target.href : target.path}
        target={target.type === "external" ? "_blank" : undefined}
        rel={target.type === "external" ? "noopener noreferrer" : undefined}
        onClick={
          target.type === "workspace"
            ? (event) => {
                event.preventDefault();
                void dispatch(openFile({ path: target.path, source: "task-artifact" }));
              }
            : undefined
        }
      >
        {href}
      </a>
    </span>
  );
}
