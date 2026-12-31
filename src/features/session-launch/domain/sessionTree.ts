import type { PiRpcSessionRelations } from "../../../types/piRpc";

interface TreeIdentity {
  sessionId: string;
  transcript: string | null;
  taskPath?: string | null;
}

function taskKey(path: string | null | undefined, workspaceRoot: string) {
  if (!path) return null;
  const prefix = `${workspaceRoot.replace(/\/$/, "")}/`;
  const relative = path.startsWith(prefix) ? path.slice(prefix.length) : path;
  return relative.startsWith("epics/") ? relative : null;
}

export function sessionTreeParents(
  tabs: readonly TreeIdentity[],
  relations: PiRpcSessionRelations | null,
  workspaceRoot: string | null,
): ReadonlyMap<string, string> {
  if (!relations || !workspaceRoot) return new Map();
  const open = tabs.map((tab) => ({ ...tab, task: taskKey(tab.taskPath, workspaceRoot) }));
  const byTranscript = new Map<string, (typeof open)[number]>();
  for (const tab of open) {
    if (tab.transcript && !byTranscript.has(tab.transcript)) byTranscript.set(tab.transcript, tab);
  }
  const delegated = new Map(
    relations.creators.map(({ transcript, coordinator }) => [transcript, coordinator]),
  );
  const taskLinks = new Map(relations.tasks.map((task) => [task.task, task]));
  const preferred = new Map<string, string>();
  for (const child of open) {
    const task = child.task ? taskLinks.get(child.task) : undefined;
    const delegatedTo = child.transcript ? delegated.get(child.transcript) : undefined;
    const eligible = (tab: (typeof open)[number] | undefined) =>
      tab && tab.sessionId !== child.sessionId && (!child.task || tab.task !== child.task);
    const coordinator = [task?.dutyCoordinator, delegatedTo, task?.createdBy]
      .map((transcript) => (transcript ? byTranscript.get(transcript) : undefined))
      .find(eligible);
    const watchers = new Set(task?.watchers);
    const parent =
      coordinator ??
      open.find((tab) => tab.transcript && watchers.has(tab.transcript) && eligible(tab));
    if (parent) preferred.set(child.sessionId, parent.sessionId);
  }
  return new Map([...preferred].filter(([, parent]) => !preferred.has(parent)));
}

interface TreeRow {
  tab: { sessionId: string; groupId?: string | null };
}

interface Child<Row> {
  row: Row;
  parentId: string;
}

function listedChildren<Row>(children: readonly Child<Row>[]) {
  return children;
}

export function sessionTreeRows<Row extends TreeRow>(
  rows: readonly Row[],
  parents: ReadonlyMap<string, string>,
) {
  const openIds = new Set(rows.map(({ tab }) => tab.sessionId));
  const childrenByParent = new Map<string, Child<Row>[]>();
  const top: Row[] = [];
  for (const row of rows) {
    const parentId = parents.get(row.tab.sessionId);
    if (!parentId || !openIds.has(parentId)) {
      top.push(row);
      continue;
    }
    const children = childrenByParent.get(parentId) ?? [];
    children.push({ row, parentId });
    childrenByParent.set(parentId, children);
  }
  return top.map((row, index) => ({
    row,
    startsGroup: index === 0 || (top[index - 1].tab.groupId ?? null) !== (row.tab.groupId ?? null),
    children: listedChildren(childrenByParent.get(row.tab.sessionId) ?? []),
  }));
}
