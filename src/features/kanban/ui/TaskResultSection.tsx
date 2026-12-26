import { normalizePath } from "../../../parsers/path-helpers";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import type { TaskSummary } from "../../../types";
import { openFile, openMarkdownLink, resolveMarkdownLinkTarget } from "../../editor/commands";
import { PiTaskResult } from "../../session-interaction/ui/PiMarkdown";

export function TaskResultSection({
  task,
  handoff,
  status,
  mode,
}: {
  task: TaskSummary;
  handoff: string;
  status: "done" | "cancelled";
  mode: "kanban" | "cockpit";
}) {
  const dispatch = useAppDispatch();
  const workspace = useAppSelector((state) => state.workspace.summary?.root);
  const basePath = `${task.path}/checklist.md`;

  function resolveLink(href: string | undefined) {
    if (href?.startsWith("file://") && !/^file:\/\/(?:localhost)?\//.test(href)) return null;
    const target = resolveMarkdownLinkTarget(basePath, href);
    if (target.type === "external") return target;
    if (target.type !== "workspace" || !workspace) return null;
    const path = normalizePath(target.path);
    return path.startsWith(`${workspace}/`) ? { ...target, path } : null;
  }

  return (
    <PiTaskResult
      className="kanban-detail-section kanban-task-result"
      text={handoff}
      status={status}
      canOpenLink={(href) => resolveLink(href) !== null}
      onOpenMarkdownLink={(href) => {
        const target = resolveLink(href);
        if (target?.type === "external") {
          void openMarkdownLink(dispatch, {
            basePath,
            href: target.href,
            source: "task-artifact",
            unsupportedLabel: "Unsupported task result link",
          });
        } else if (target?.type === "workspace") {
          void dispatch(
            openFile({
              path: target.path,
              source: mode === "cockpit" ? "task-cockpit" : "task-artifact",
            }),
          );
        }
      }}
    />
  );
}
