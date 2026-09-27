import { useEffect } from "react";
import { nanoid } from "@reduxjs/toolkit";
import { useAppDispatch, useAppSelector } from "../../../store/hooks";
import { workspaceDriftSlice } from "../state/workspaceDriftSlice";
import { recheckWorkspaceDrift } from "../state/workspaceDriftThunks";

/** App lifetime, independent of wizard/dialog visibility and summary refresh identity. */
export function useWorkspaceDriftCheck() {
  const dispatch = useAppDispatch();
  const root = useAppSelector((state) => state.workspace.summary?.root ?? null);
  useEffect(() => {
    if (!root) return;
    const lifetime = nanoid();
    dispatch(workspaceDriftSlice.actions.lifetimeStarted({ root, lifetime }));
    void dispatch(recheckWorkspaceDrift());
    return () => {
      dispatch(workspaceDriftSlice.actions.lifetimeEnded(lifetime));
    };
  }, [dispatch, root]);
}
