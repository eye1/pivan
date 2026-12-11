import { useCallback, useEffect, useState } from "react";
import { reportRecoverySurface, noteRecoverySurfaceIntent } from "../frontendRecovery";
import { LIVE_COCKPIT_TAB_ID } from "../../shared/editorTabs";
import { useAppDispatch, useAppSelector, useAppStore } from "../../store/hooks";
import { startDialogClosed } from "../../features/kanban/state/kanbanStartDialogSlice";
import { userNavigated } from "../../features/editor/state/tabsSlice";
import {
  selectActiveTabId,
  selectTabActivationRequestId,
} from "../../features/editor/state/tabsSelectors";
import type { KanbanFilterToolbarState } from "../../features/kanban/ui/KanbanBoardPane";

const KANBAN_EMPTY_ANCHOR = "__kanban-empty-anchor__";
type KanbanAnchor = { tabId: string; activationRequestId: number };

export function useEditorKanban(enabled = true) {
  const dispatch = useAppDispatch();
  const store = useAppStore();
  const activeTabId = useAppSelector(selectActiveTabId);
  const [anchor, setAnchor] = useState<KanbanAnchor | null>({
    tabId: KANBAN_EMPTY_ANCHOR,
    activationRequestId: 0,
  });
  const [filterToolbar, setFilterToolbar] = useState<KanbanFilterToolbarState | null>(null);
  const [velocityOpen, setVelocityOpen] = useState(false);
  const visible = useAppSelector(
    (state) =>
      enabled &&
      anchor?.tabId === (selectActiveTabId(state) ?? KANBAN_EMPTY_ANCHOR) &&
      anchor.activationRequestId === selectTabActivationRequestId(state),
  );

  useEffect(() => {
    if (!enabled) return;
    reportRecoverySurface(
      visible ? "kanban" : activeTabId === LIVE_COCKPIT_TAB_ID ? "cockpit" : "editor",
    );
  }, [enabled, visible, activeTabId]);

  const open = useCallback(() => {
    const state = store.getState();
    dispatch(userNavigated());
    noteRecoverySurfaceIntent();
    dispatch(startDialogClosed());
    setVelocityOpen(false);
    setAnchor({
      tabId: selectActiveTabId(state) ?? KANBAN_EMPTY_ANCHOR,
      activationRequestId: selectTabActivationRequestId(state),
    });
  }, [dispatch, store]);
  const hide = useCallback(() => {
    noteRecoverySurfaceIntent();
    dispatch(startDialogClosed());
    setVelocityOpen(false);
    setAnchor(null);
  }, [dispatch]);
  const onFilterToolbarStateChange = useCallback(
    (state: KanbanFilterToolbarState | null) => setFilterToolbar(state),
    [],
  );

  return {
    visible,
    open,
    hide,
    filterToolbar,
    onFilterToolbarStateChange,
    velocityOpen,
    setVelocityOpen,
  };
}
