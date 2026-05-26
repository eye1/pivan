import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { selectDesiredCockpitDiff } from "../store/selectors/cockpitSelectors";
import { selectCockpitDiffSelection } from "../store/selectors/sessionsSelectors";
import { cockpitDiffSelected } from "../store/slices/sessionsSlice";
import type { CockpitDiffSelection } from "../types";

function sameSelection(a: CockpitDiffSelection | null, b: CockpitDiffSelection | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.turnId === b.turnId && a.path === b.path;
}

/** Watches selectDesiredCockpitDiff and dispatches cockpitDiffSelected when desired ≠ current. */
export function useCockpitAutoSelect(liveCockpitSessionId: number | null) {
  const dispatch = useAppDispatch();
  const desired = useAppSelector(selectDesiredCockpitDiff);
  const current = useAppSelector(selectCockpitDiffSelection);

  useEffect(() => {
    if (liveCockpitSessionId === null) return;
    if (sameSelection(desired, current)) return;
    dispatch(
      cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection: desired, source: "auto" }),
    );
  }, [desired, current, liveCockpitSessionId, dispatch]);
}
