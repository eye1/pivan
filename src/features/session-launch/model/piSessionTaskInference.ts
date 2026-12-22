import type { TaskSummary, WorkspaceSummary } from "../../../types";
import type { PiRpcActivityEntry, PiSessionHistory } from "../../../shared/piActivity";
import {
  isPiSessionDisplayType,
  type PiSessionDisplayType,
} from "../../../shared/piSessionIdentity";
import { validatedResumeGrouping } from "../../../shared/piSessionIdentity";
import { isGuidedCreateTaskSessionReference } from "./piSessionTaskAssociation";
import { findGuidedTaskCreationEvidenceInActivity } from "./guidedTaskCreationAssociation";

interface ResumablePiSessionReference {
  id?: string | null;
  label?: string | null;
  path?: string | null;
}

interface ResumedPiSessionTaskInferenceInput {
  workspace: WorkspaceSummary | null;
  session: ResumablePiSessionReference;
  launchDisplayType?: PiSessionDisplayType;
  savedGrouping?: PiSessionHistory["savedEpicGrouping"];
  entries?: PiRpcActivityEntry[];
}

interface ResumedPiSessionTaskInferenceResult {
  task: TaskSummary;
  taskPath: string;
  source: "explicit-task-path" | "guided-task-creation" | "session-metadata" | "activity";
}

type InferenceSource = ResumedPiSessionTaskInferenceResult["source"];

type CandidateBucket = {
  source: InferenceSource;
  taskPaths: Set<string>;
};

const TASK_DIR_PATTERN = /\b(t[0-9]{3,4}(?:-[a-z0-9][a-z0-9._-]*)?)\b/g;
const EPIC_TASK_REF_PATTERN = /\b(E[0-9]{4})\s*\/\s*(T[0-9]{3,4})\b/gi;
const MAX_TEXT_CHARS = 200_000;

function normalizeText(value: string): string {
  return value.toLowerCase().replace(/\\/g, "/");
}

function normalizePathish(value: string): string {
  return normalizeText(value).replace(/\/+$/, "");
}

function boundaryIncludes(haystack: string, needle: string): boolean {
  if (!needle) return false;
  const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(haystack);
}

function listTasks(workspace: WorkspaceSummary): TaskSummary[] {
  return workspace.epics.flatMap((epic) => epic.tasks);
}

function findTaskByPath(workspace: WorkspaceSummary, taskPath: string | null | undefined) {
  let normalized = taskPath ? normalizePathish(taskPath) : "";
  if (!normalized) return null;
  if (normalized.startsWith("epics/"))
    normalized = `${normalizePathish(workspace.root)}/${normalized}`;
  for (const [oldPath, newPath] of Object.entries(workspace.historicalTaskPaths ?? {})) {
    if (normalized === normalizePathish(`${workspace.root}/${oldPath}`)) {
      normalized = normalizePathish(`${workspace.root}/${newPath}`);
      break;
    }
  }
  return listTasks(workspace).find((task) => normalizePathish(task.path) === normalized) ?? null;
}

function taskDirectoryName(task: TaskSummary): string {
  const segments = task.path.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? `${task.id}-${task.slug}`;
}

function taskRelativePath(workspace: WorkspaceSummary, task: TaskSummary): string | null {
  const root = normalizePathish(workspace.root);
  const path = normalizePathish(task.path);
  if (!root || !path.startsWith(`${root}/`)) return null;
  return path.slice(root.length + 1);
}

function buildTaskLookup(workspace: WorkspaceSummary) {
  const tasks = listTasks(workspace);
  const byTaskId = new Map<string, TaskSummary[]>();
  const byEpicTaskRef = new Map<string, TaskSummary>();
  const byTaskDir = new Map<string, TaskSummary[]>();

  for (const epic of workspace.epics) {
    for (const task of epic.tasks) {
      const taskId = task.id.toLowerCase();
      byTaskId.set(taskId, [...(byTaskId.get(taskId) ?? []), task]);
      byEpicTaskRef.set(`${epic.id.toLowerCase()}/${taskId}`, task);
      const dir = taskDirectoryName(task).toLowerCase();
      byTaskDir.set(dir, [...(byTaskDir.get(dir) ?? []), task]);
    }
  }

  for (const [oldPath, newPath] of Object.entries(workspace.historicalTaskPaths ?? {})) {
    const task = findTaskByPath(workspace, newPath);
    if (!task) continue;
    const parts = oldPath.toLowerCase().split("/");
    const dir = parts[2];
    if (parts.length !== 3 || !dir) continue;
    const id = dir.split("-")[0];
    byTaskId.set(id, [...(byTaskId.get(id) ?? []), task]);
    byEpicTaskRef.set(`${parts[1].slice(0, 5)}/${id}`, task);
    byTaskDir.set(dir, [...(byTaskDir.get(dir) ?? []), task]);
  }
  return { tasks, byTaskId, byEpicTaskRef, byTaskDir };
}

function addCandidate(bucket: CandidateBucket, task: TaskSummary | null | undefined): void {
  if (task) bucket.taskPaths.add(task.path);
}

function addExactTaskPathCandidates(
  bucket: CandidateBucket,
  text: string,
  workspace: WorkspaceSummary,
): void {
  const normalized = normalizeText(text);
  for (const [oldPath, newPath] of Object.entries(workspace.historicalTaskPaths ?? {})) {
    if (
      boundaryIncludes(normalized, normalizePathish(`${workspace.root}/${oldPath}`)) ||
      boundaryIncludes(normalized, normalizePathish(oldPath))
    ) {
      addCandidate(bucket, findTaskByPath(workspace, newPath));
    }
  }
  for (const task of listTasks(workspace)) {
    const absolute = normalizePathish(task.path);
    const relative = taskRelativePath(workspace, task);
    if (absolute && normalized.includes(absolute)) {
      addCandidate(bucket, task);
      continue;
    }
    if (relative && normalized.includes(relative)) {
      addCandidate(bucket, task);
    }
  }
}

function addReferenceCandidates(
  bucket: CandidateBucket,
  text: string,
  workspace: WorkspaceSummary,
  allowBareTaskId: boolean,
): void {
  const lookup = buildTaskLookup(workspace);
  const normalized = normalizeText(text);

  addExactTaskPathCandidates(bucket, normalized, workspace);

  for (const match of normalized.matchAll(EPIC_TASK_REF_PATTERN)) {
    const ref = `${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
    addCandidate(bucket, lookup.byEpicTaskRef.get(ref));
  }

  for (const match of normalized.matchAll(TASK_DIR_PATTERN)) {
    const token = match[1].toLowerCase();
    if (token.includes("-")) {
      const taskDirMatches = lookup.byTaskDir.get(token) ?? [];
      if (taskDirMatches.length === 1) addCandidate(bucket, taskDirMatches[0]);
      continue;
    }
    if (!allowBareTaskId) continue;
    const taskMatches = lookup.byTaskId.get(token) ?? [];
    if (taskMatches.length === 1) addCandidate(bucket, taskMatches[0]);
  }

  for (const task of lookup.tasks) {
    const dir = taskDirectoryName(task).toLowerCase();
    if (boundaryIncludes(normalized, dir)) addCandidate(bucket, task);
  }
}

function compactTextParts(parts: Array<string | null | undefined>): string {
  const out: string[] = [];
  let chars = 0;
  for (const part of parts) {
    const text = part?.trim();
    if (!text) continue;
    if (chars >= MAX_TEXT_CHARS) break;
    const slice = text.slice(0, Math.max(0, MAX_TEXT_CHARS - chars));
    out.push(slice);
    chars += slice.length;
  }
  return out.join("\n");
}

function activityEntryText(entry: PiRpcActivityEntry): Array<string | null | undefined> {
  switch (entry.type) {
    case "initial-prompt":
      return [entry.taskPath, entry.text];
    case "user-input":
      return [entry.text];
    case "text":
    case "thinking":
      return [entry.delta];
    case "tool-use":
      return [JSON.stringify(entry.input)];
    case "tool-result":
      return [entry.filePath, entry.resultMeta, entry.content];
    case "tool-call-streaming":
      return [entry.name, entry.partialArgs];
    case "compact":
      return [entry.title, entry.detail, entry.meta, entry.filePath];
    case "question":
      return [entry.label, ...(entry.options ?? [])];
    case "status":
      return [entry.status];
    default:
      return [];
  }
}

function resolveBucket(
  bucket: CandidateBucket,
  workspace: WorkspaceSummary,
): ResumedPiSessionTaskInferenceResult | null {
  if (bucket.taskPaths.size !== 1) return null;
  const taskPath = [...bucket.taskPaths][0];
  const task = findTaskByPath(workspace, taskPath);
  return task ? { task, taskPath: task.path, source: bucket.source } : null;
}

export function inferTaskForResumedPiSession({
  workspace,
  session,
  launchDisplayType,
  savedGrouping,
  entries = [],
}: ResumedPiSessionTaskInferenceInput): ResumedPiSessionTaskInferenceResult | null {
  if (!workspace) return null;

  const savedDisplayType = validatedResumeGrouping(savedGrouping, workspace)?.displayType;
  const displayType =
    launchDisplayType ?? (isPiSessionDisplayType(savedDisplayType) ? savedDisplayType : undefined);
  if (displayType === "epic") return null;

  const firstPrompt = entries.find(
    (entry) =>
      entry.type === "initial-prompt" ||
      entry.type === "user-input" ||
      (entry.type === "compact" &&
        (entry.originalType === "initial-prompt" || entry.originalType === "user-input")),
  );
  const roleText =
    firstPrompt &&
    ("text" in firstPrompt
      ? firstPrompt.text
      : firstPrompt.type === "compact"
        ? firstPrompt.detail
        : "");
  if (
    !displayType &&
    roleText?.startsWith("You are a long-lived Pivan epic assistant focused on ")
  ) {
    return null;
  }

  const explicitBucket: CandidateBucket = { source: "explicit-task-path", taskPaths: new Set() };
  for (const entry of entries) {
    if (entry.type === "initial-prompt") {
      addCandidate(explicitBucket, findTaskByPath(workspace, entry.taskPath));
    }
  }
  const explicitMatch = resolveBucket(explicitBucket, workspace);
  if (explicitMatch) return explicitMatch;
  if (explicitBucket.taskPaths.size > 1) return null;

  if (
    roleText &&
    [
      "You are a dedicated Pivan optimization-analysis session launched from the Cockpit wrench (General or Friction).",
      "You are a dedicated Pivan widget-analysis session launched from an Indicators widget wrench.",
      "You are a dedicated Pivan single-entry friction evaluation and ticket-proposal session.",
      "You are a dedicated Pivan storage cleanup session launched from the Storage widget wrench.",
    ].some((role) => roleText.startsWith(role))
  ) {
    return null;
  }
  if (isGuidedCreateTaskSessionReference(session)) {
    const evidence = findGuidedTaskCreationEvidenceInActivity({ workspace, entries });
    return evidence
      ? {
          task: evidence.task,
          taskPath: evidence.taskPath,
          source: "guided-task-creation",
        }
      : null;
  }

  const sessionMetadataBucket: CandidateBucket = {
    source: "session-metadata",
    taskPaths: new Set(),
  };
  const sessionText = compactTextParts([session.id, session.label, session.path]);
  addReferenceCandidates(sessionMetadataBucket, sessionText, workspace, true);
  const sessionMatch = resolveBucket(sessionMetadataBucket, workspace);
  if (sessionMatch) return sessionMatch;
  if (sessionMetadataBucket.taskPaths.size > 1) return null;

  const activityBucket: CandidateBucket = { source: "activity", taskPaths: new Set() };
  const activityText = compactTextParts(entries.flatMap(activityEntryText));
  addReferenceCandidates(activityBucket, activityText, workspace, false);
  return resolveBucket(activityBucket, workspace);
}
