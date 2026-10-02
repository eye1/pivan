/** Editor intent and fact-refresh API. No renderer/Monaco modules are imported here. */
export {
  openFile,
  openLiveLog,
  openFileWithSystemApp,
  openTaskArtifactForTask,
  saveTabContent,
  refreshOpenCleanTabsFromDisk,
  refreshActiveTab,
  userOpenCockpit,
  userToggleCockpit,
} from "./state/tabsThunks";
