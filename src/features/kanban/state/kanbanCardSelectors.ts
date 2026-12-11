import { createSelector } from "@reduxjs/toolkit";
import type { WorkspaceSummary } from "../../../types";
import { deriveKanbanCards, retainTaskBriefs, type KanbanCard } from "../model/kanbanBoard";

const NO_CARDS: KanbanCard[] = [];

export const selectKanbanCards = createSelector(
  [(summary: WorkspaceSummary | null) => summary],
  (summary) => {
    if (!summary) return NO_CARDS;
    retainTaskBriefs(summary.epics);
    return deriveKanbanCards(summary.epics);
  },
);
