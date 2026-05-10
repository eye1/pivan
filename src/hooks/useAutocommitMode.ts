import { useCallback } from "react";
import { useAppDispatch, useAppSelector } from "../store/hooks";
import type { RootState } from "../store/store";
import { persistAutoCommitPref } from "../store/thunks/autocommitThunks";

// ---------------------------------------------------------------------------
// useAutocommitMode — thin Redux selector facade.
// IO lives in autocommitThunks.ts. No invoke() calls.
// ---------------------------------------------------------------------------

export function useAutocommitMode() {
  const dispatch = useAppDispatch();
  const autoCommitEnabled = useAppSelector((s: RootState) => s.uiPrefs.autoCommitEnabled);

  const setAutoCommitEnabled = useCallback(async (nextValue: boolean) => {
    await dispatch(persistAutoCommitPref(nextValue)).unwrap().catch(() => {});
  }, [dispatch]);

  return {
    autoCommitEnabled,
    setAutoCommitEnabled,
  };
}
