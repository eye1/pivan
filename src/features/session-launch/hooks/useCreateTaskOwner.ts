import { useState } from "react";
import { isEpicAssistantRole } from "../../../shared/piSessionIdentity";
import type { DisplayedPiSessionTab } from "../domain/shellModel";
import { useDutyEnabled } from "./useDutyEnabled";

export function useCreateTaskOwner(
  active: boolean,
  workspace: string | undefined,
  epic: string,
  tabs: readonly DisplayedPiSessionTab[] | undefined,
) {
  const dutyOn = useDutyEnabled(active && Boolean(workspace));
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
          { id: "", label: dutyOn ? "Duty" : "Duty (off)" },
          ...assistants.map((tab) => ({ id: tab.sessionId, label: tab.label })),
        ]
      : [],
    autostartAvailable: dutyOn || Boolean(selected),
    select: (id: string) => setChoice({ scope, id }),
  };
}
