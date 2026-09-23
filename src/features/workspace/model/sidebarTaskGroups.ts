import type { EpicSummary } from "../../../types";
import { isCompletedEpic, isDoneTask, isOngoingEpic } from "../../../parsers/status-helpers";

export type SidebarEpicGroups = {
  ongoing: EpicSummary[];
  activeInitiatives: EpicSummary[];
  completedInitiatives: EpicSummary[];
};

function sortEpicsByTicketNumber(epics: EpicSummary[]): EpicSummary[] {
  return [...epics].sort((left, right) => {
    const byId = left.id.localeCompare(right.id, undefined, { numeric: true });
    return byId !== 0 ? byId : left.path.localeCompare(right.path);
  });
}

function isTaskCompleteOngoingEpic(epic: EpicSummary): boolean {
  return isOngoingEpic(epic) && epic.tasks.length > 0 && epic.tasks.every(isDoneTask);
}

export function groupSidebarEpics(epics: EpicSummary[], hideDone: boolean): SidebarEpicGroups {
  const ongoing = sortEpicsByTicketNumber(
    epics.filter((epic) => isOngoingEpic(epic) && (!hideDone || !isTaskCompleteOngoingEpic(epic))),
  );
  const initiatives = epics.filter((epic) => !isOngoingEpic(epic));
  const activeInitiatives = sortEpicsByTicketNumber(
    initiatives.filter((epic) => !isCompletedEpic(epic)),
  );
  const completedInitiatives = sortEpicsByTicketNumber(initiatives.filter(isCompletedEpic));

  return {
    ongoing,
    activeInitiatives,
    completedInitiatives: hideDone ? [] : completedInitiatives,
  };
}
