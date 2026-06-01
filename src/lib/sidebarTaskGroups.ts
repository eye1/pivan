import type { EpicSummary } from "../types";
import { filterVisibleTasks, isCompletedEpic, isOngoingEpic } from "../parsers";

export type SidebarEpicGroups = {
  ongoing: EpicSummary[];
  activeInitiatives: EpicSummary[];
  completedInitiatives: EpicSummary[];
};

function epicSortLabel(epic: EpicSummary): string {
  return `${epic.slug || ""} ${epic.id}`.toLocaleLowerCase();
}

function sortEpicsAlphabetically(epics: EpicSummary[]): EpicSummary[] {
  return [...epics].sort((left, right) => {
    const byLabel = epicSortLabel(left).localeCompare(epicSortLabel(right));
    return byLabel !== 0 ? byLabel : left.path.localeCompare(right.path);
  });
}

export function groupSidebarEpics(epics: EpicSummary[], hideDone: boolean): SidebarEpicGroups {
  const visibleTaskCount = (epic: EpicSummary) => filterVisibleTasks(epic.tasks, hideDone).length;

  const ongoing = sortEpicsAlphabetically(epics.filter(isOngoingEpic)).filter(
    (epic) => !hideDone || visibleTaskCount(epic) > 0,
  );
  const initiatives = epics.filter((epic) => !isOngoingEpic(epic));
  const activeInitiatives = sortEpicsAlphabetically(
    initiatives
      .filter((epic) => !isCompletedEpic(epic))
      .filter((epic) => !hideDone || visibleTaskCount(epic) > 0),
  );
  const completedInitiatives = sortEpicsAlphabetically(initiatives.filter(isCompletedEpic));

  return {
    ongoing,
    activeInitiatives,
    completedInitiatives: hideDone ? [] : completedInitiatives,
  };
}
