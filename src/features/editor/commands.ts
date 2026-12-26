import { openUrl } from "@tauri-apps/plugin-opener";
import { formatError } from "../../lib/format";
import { workspaceErrorSet } from "../../store/slices/uiPrefsSlice";
import type { AppDispatch } from "../../store/store";
import {
  openMarkdownLinkWithEffects,
  type MarkdownLinkRequest,
} from "./application/markdownLinkOpening";
import { openFile } from "./state/tabsThunks";

export function openMarkdownLink(dispatch: AppDispatch, request: MarkdownLinkRequest) {
  return openMarkdownLinkWithEffects(request, {
    openUrl,
    openFile: (target) => dispatch(openFile(target)).unwrap(),
    setError: (message) => dispatch(workspaceErrorSet(message)),
    reportError: (error, context) => dispatch(workspaceErrorSet(formatError(error, context))),
  });
}

export { resolveMarkdownLinkTarget } from "./domain/markdownLinks";
export { userOpenEditor } from "./state/tabsSlice";
export {
  openFile,
  openBuiltInAsset,
  openFileWithSystemApp,
  openTaskArtifactForTask,
  saveTabContent,
  refreshOpenCleanTabsFromDisk,
  refreshActiveTab,
  userOpenCockpit,
  userToggleCockpit,
} from "./state/tabsThunks";
