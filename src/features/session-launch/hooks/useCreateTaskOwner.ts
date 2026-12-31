import { useState } from "react";
import { isEpicAssistantRole } from "../../../shared/piSessionIdentity";
import type { DisplayedPiSessionTab } from "../domain/shellModel";

export function useCreateTaskOwner(
  workspace: string | undefined,
  epic: string,
  tabs: readonly DisplayedPiSessionTab[] | undefined,
) {
  const scope = JSON.stringify([workspace, epic]);
  const [choice, setChoice] = useState<{ scope: string; id: string }>();
  const assistantId = choice?.scope === scope ? choice.id || undefined : undefined;
  const assistants =
    tabs?.filter(
      (tab) =>
        isEpicAssistantRole(tab.displayRole) &&
        tab.groupId === epic &&
        tab.cockpitSessionId !== null,
    ) ?? [];
  const selected = assistants.find((tab) => tab.sessionId === assistantId);
  return {
    assistantId,
    selectedKey: selected?.sessionId ?? "",
    options: assistants.length
      ? [
          { id: "", label: "Duty" },
          ...assistants.map((tab) => ({ id: tab.sessionId, label: tab.label })),
        ]
      : [],
    select: (id: string) => setChoice({ scope, id }),
  };
}
