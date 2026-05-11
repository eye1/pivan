import type { CockpitTurn, CockpitTurnFile } from "../types";

// Harness-path filtering — determines whether a file path belongs to a harness-review file
// (epic/task artifacts, audits, reports, workspace-level markdown files).

export function isHarnessReviewPath(path: string): boolean {
  return (
    /\/epics\//.test(path) ||
    /\/audits\//.test(path) ||
    /\/reports\//.test(path) ||
    /\/(CLAUDE|README|SETUP|MEMORY|repos)\.md$/.test(path) ||
    /\/(INDEX|epic|checklist|plan|trace)\.md$/.test(path)
  );
}

// Turn file helpers

export function getTurnFiles(turn: CockpitTurn): CockpitTurnFile[] {
  return Object.values(turn.files)
    .filter((file) => !isHarnessReviewPath(file.path))
    .sort((left, right) => right.lastEditTs - left.lastEditTs);
}

export function getVisibleTurns(turns: CockpitTurn[]): CockpitTurn[] {
  return turns.filter((turn) => getTurnFiles(turn).some((file) => file.edits.length > 0));
}
