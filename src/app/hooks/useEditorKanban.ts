import { useCallback, useEffect, useState } from "react";
import { reportRecoverySurface, noteRecoverySurfaceIntent } from "../frontendRecovery";
import { LIVE_COCKPIT_TAB_ID } from "../../shared/editorTabs";
import { useAppSelector } from "../../store/hooks";
import {
  selectActiveTabId,
  selectTabActivationRequestId,
} from "../../features/editor/state/tabsSelectors";
import type { KanbanFilterToolbarState } from "../../features/kanban/ui/KanbanBoardPane";

const KANBAN_EMPTY_ANCHOR = "__kanban-empty-anchor__";
type KanbanAnchor = { tabId: string; activationRequestId: number };

// Called unconditionally at the EditorArea lifetime, not at the board lifetime.
// Explicit repeated tab activation must leave the board; background facts must not.
export function useEditorKanban() {
  const activeTabId = useAppSelector(selectActiveTabId);
  const activationRequestId = useAppSelector(selectTabActivationRequestId);
  const currentAnchor = activeTabId ?? KANBAN_EMPTY_ANCHOR;
  const [anchor, setAnchor] = useState<KanbanAnchor | null>({
    tabId: KANBAN_EMPTY_ANCHOR,
    activationRequestId: 0,
  });
  const [filterToolbar, setFilterToolbar] = useState<KanbanFilterToolbarState | null>(null);
  const [velocityOpen, setVelocityOpen] = useState(false);
  const visible =
    anchor?.tabId === currentAnchor && anchor.activationRequestId === activationRequestId;

  useEffect(() => {
    reportRecoverySurface(
      visible ? "kanban" : activeTabId === LIVE_COCKPIT_TAB_ID ? "cockpit" : "editor",
    );
  }, [visible, activeTabId]);

  const open = useCallback(() => {
    noteRecoverySurfaceIntent();
    setVelocityOpen(false);
    setAnchor({ tabId: currentAnchor, activationRequestId });
  }, [currentAnchor, activationRequestId]);
  const hide = useCallback(() => {
    noteRecoverySurfaceIntent();
    setVelocityOpen(false);
    setAnchor(null);
  }, []);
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
