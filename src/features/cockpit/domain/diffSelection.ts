import type { CockpitDiffSelection } from "../../../shared/cockpitFacts";
import type { getSessionFiles } from "./cockpit";

export function deriveDesiredCockpitDiff(
  files: ReturnType<typeof getSessionFiles>,
  currentSelection: CockpitDiffSelection | null,
  followLatest: boolean,
): CockpitDiffSelection | null {
  if (files.length === 0) return null;

  const newestSelection = { path: files[0].path };
  if (!currentSelection) return newestSelection;

  const currentStillValid = files.some((file) => file.path === currentSelection.path);
  if (!currentStillValid) return newestSelection;

  if (followLatest) return newestSelection;

  return currentSelection;
}
