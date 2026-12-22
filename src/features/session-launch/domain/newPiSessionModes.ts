export type NewPiSessionMode = "plain" | "resume" | "epic-assistant" | "create-task";

export function buildEpicAssistantPiSessionLabel(): string {
  return "Epic assistant";
}

export function buildEpicAssistantPiSessionName(): string {
  return "Epic assistant";
}

function parseEpicIdNumber(epicId: string): number | null {
  const match = /^E(\d+)\b/i.exec(epicId.trim());
  if (!match) return null;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) ? parsed : null;
}

export function orderEpicsByDescendingNumericId<Epic extends { id: string }>(
  epics: readonly Epic[],
): Epic[] {
  return epics
    .map((epic, index) => ({ epic, index, numericId: parseEpicIdNumber(epic.id) }))
    .sort((left, right) => {
      if (left.numericId !== null && right.numericId !== null) {
        const numericDifference = right.numericId - left.numericId;
        return numericDifference === 0 ? left.index - right.index : numericDifference;
      }
      if (left.numericId !== null) return -1;
      if (right.numericId !== null) return 1;
      return left.index - right.index;
    })
    .map(({ epic }) => epic);
}
