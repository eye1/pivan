import { useEffect } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import { deriveDesiredCockpitDiff } from "../store/selectors/cockpitSelectors";
import {
  selectCockpitDiffSelection,
  selectCockpitFollowLatest,
} from "../store/selectors/sessionsSelectors";
import { cockpitDiffSelected } from "../store/slices/sessionsSlice";
import type { CockpitDiffSelection, CockpitSessionFile } from "../types";

function sameSelection(a: CockpitDiffSelection | null, b: CockpitDiffSelection | null): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return a.path === b.path;
}

/** Watches the visible cockpit session files and dispatches cockpitDiffSelected when desired ≠ current. */
export function useCockpitAutoSelect(
  liveCockpitSessionId: number | null,
  visibleFiles: CockpitSessionFile[],
) {
  const dispatch = useAppDispatch();
  const current = useAppSelector(selectCockpitDiffSelection);
  const followLatest = useAppSelector(selectCockpitFollowLatest);
  const desired = deriveDesiredCockpitDiff(visibleFiles, current, followLatest);

  useEffect(() => {
    if (liveCockpitSessionId === null) return;
    if (sameSelection(desired, current)) return;
    dispatch(
      cockpitDiffSelected({ sessionId: liveCockpitSessionId, selection: desired, source: "auto" }),
    );
  }, [desired, current, liveCockpitSessionId, dispatch]);
}
