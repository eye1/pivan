import type { PiSessionLaunchIdentity } from "../../../shared/piSessionIdentity";

interface ForkConfirmationFacts {
  launchIdentity?: PiSessionLaunchIdentity | null;
  hasCreationChannel: boolean;
  taskPath: string | null;
  savedConversationPath: string | null;
}

export type ForkConfirmationKind =
  "guided-create" | "implementation-linked" | "implementation-unlinked";

export interface ForkConfirmationCopy {
  title: string;
  body: string;
}

export function resolveForkConfirmationKind(
  facts: ForkConfirmationFacts,
): ForkConfirmationKind | null {
  if (facts.launchIdentity?.role === "creator" || facts.hasCreationChannel) return "guided-create";
  if (!facts.taskPath) return null;
  return facts.savedConversationPath ? "implementation-linked" : "implementation-unlinked";
}

const NEW_FILE = "The fork will use a new conversation file.";
const FILES_REMAIN = "Files already changed will remain changed.";

export function forkConfirmationCopy(kind: ForkConfirmationKind): ForkConfirmationCopy {
  switch (kind) {
    case "guided-create":
      return {
        title: "Fork this task-creation conversation?",
        body: `${NEW_FILE} Automatic task-publication linking for this session will stop; it is not transferred to the fork. Existing tickets will not be removed. ${FILES_REMAIN}`,
      };
    case "implementation-linked":
      return {
        title: "Fork this task conversation?",
        body: `${NEW_FILE} This task will remain linked to the original conversation, so Resume task will reopen the original—not this fork. ${FILES_REMAIN}`,
      };
    case "implementation-unlinked":
      return { title: "Fork this task conversation?", body: `${NEW_FILE} ${FILES_REMAIN}` };
  }
}

export function findSavedConversationPath(
  summary: {
    epics: Array<{
      tasks: Array<{
        path: string;
        kanban?: { scheduler?: { piSessionPath: string | null } | null } | null;
      }>;
    }>;
  } | null,
  taskPath: string | null,
): string | null {
  if (!summary || !taskPath) return null;
  for (const epic of summary.epics)
    for (const task of epic.tasks)
      if (task.path === taskPath) return task.kanban?.scheduler?.piSessionPath ?? null;
  return null;
}
