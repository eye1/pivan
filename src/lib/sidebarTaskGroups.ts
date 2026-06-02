import type { EpicSummary } from "../types";
import { filterVisibleTasks, isCompletedEpic, isOngoingEpic } from "../parsers";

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

export function groupSidebarEpics(epics: EpicSummary[], hideDone: boolean): SidebarEpicGroups {
  const visibleTaskCount = (epic: EpicSummary) => filterVisibleTasks(epic.tasks, hideDone).length;

  const ongoing = sortEpicsByTicketNumber(epics.filter(isOngoingEpic)).filter(
    (epic) => !hideDone || visibleTaskCount(epic) > 0,
  );
  const initiatives = epics.filter((epic) => !isOngoingEpic(epic));
  const activeInitiatives = sortEpicsByTicketNumber(
    initiatives
      .filter((epic) => !isCompletedEpic(epic))
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0),
  );
  const completedInitiatives = sortEpicsByTicketNumber(initiatives.filter(isCompletedEpic));

  return {
    ongoing,
    activeInitiatives,
    completedInitiatives: hideDone ? [] : completedInitiatives,
  };
}
