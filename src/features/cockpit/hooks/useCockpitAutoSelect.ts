import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { deriveDesiredCockpitDiff } from "../domain/diffSelection";
import { selectCockpitDiffSelection } from "../state/sessionsSelectors";
import { cockpitDiffSelected } from "../../../store/slices/sessionsSlice";
import type { CockpitDiffSelection, CockpitSessionFile } from "../../../shared/cockpitFacts";

function sameSelection(a: CockpitDiffSelection | null, b: CockpitDiffSelection | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.path === b.path;
}

/** Watches the visible cockpit session files and dispatches cockpitDiffSelected when desired ≠ current. */
export function useCockpitAutoSelect(
  liveCockpitSessionId: number | null,
  visibleFiles: CockpitSessionFile[],
  projectionReady = true,
) {
  const dispatch = useAppDispatch();
  const current = useAppSelector(selectCockpitDiffSelection);
  const desired = deriveDesiredCockpitDiff(visibleFiles, current);

  useEffect(() => {
    if (liveCockpitSessionId === null || !projectionReady) return;
    if (sameSelection(desired, current)) return;
    dispatch(cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection: desired }));
  }, [desired, current, liveCockpitSessionId, projectionReady, dispatch]);
}
