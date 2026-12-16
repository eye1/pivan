import { expect, it } from "vitest";
import {
  findSavedConversationPath,
  forkConfirmationCopy,
  resolveForkConfirmationKind,
} from "../features/session-interaction/domain/forkConfirmation";

const taskPath = "/ws/epics/E0001-x/T0001-job";
const savedPath = "/saved/original.jsonl";

function kindFor(
  task: string | null,
  saved: string | null,
  launchIdentity?: { role: "creator" },
  hasCreationChannel = false,
) {
  const summary = {
    epics: [{ tasks: [{ path: taskPath, kanban: { scheduler: { piSessionPath: saved } } }] }],
  };
  return resolveForkConfirmationKind({
    launchIdentity,
    hasCreationChannel,
    taskPath: task,
    savedConversationPath: findSavedConversationPath(summary, task),
  });
}

it.each([
  ["with a saved link", savedPath, "implementation-linked"],
  ["without a saved link", null, "implementation-unlinked"],
] as const)("warns an implementation session %s", (_, saved, kind) => {
  expect(kindFor(taskPath, saved)).toBe(kind);
  const { title, body } = forkConfirmationCopy(kind);
  expect(title).toBe("Fork this task conversation?");
  expect(body).toContain("The fork will use a new conversation file.");
  expect(body).toContain("Files already changed will remain changed.");
  if (saved) expect(body).toContain("Resume task will reopen the original—not this fork");
  else expect(body).not.toContain("Resume");
});

it.each([
  ["before publication", null, null, { role: "creator" }, false],
  ["after association", taskPath, savedPath, { role: "creator" }, true],
  ["by publication channel alone", null, null, undefined, true],
] as const)("uses guided Create wording %s", (_, task, saved, identity, channel) => {
  expect(kindFor(task, saved, identity, channel)).toBe("guided-create");
  const { title, body } = forkConfirmationCopy("guided-create");
  expect(title).toBe("Fork this task-creation conversation?");
  expect(body).toContain("Automatic task-publication linking for this session will stop");
  expect(body).toContain("Existing tickets will not be removed.");
  expect(body).not.toContain("Resume task");
});

it("does not warn an ordinary session with a task-like label", () => {
  const ordinarySession = {
    label: "T0001 · job",
    hasCreationChannel: false,
    taskPath: null,
    savedConversationPath: null,
  };
  expect(resolveForkConfirmationKind(ordinarySession)).toBeNull();
});
