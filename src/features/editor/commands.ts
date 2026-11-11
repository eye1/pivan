/** Editor intent and fact-refresh API. No renderer/Monaco modules are imported here. */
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
