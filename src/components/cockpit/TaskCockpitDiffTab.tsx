import type { CockpitDiffSelection, CockpitSessionFile, EditRecord } from "../../types";
import { countSessionFileEdits } from "../../lib/cockpit";
import { CockpitDiffPane } from "../CockpitDiffPane";
import { CockpitSessionFileList } from "../CockpitSessionFileList";

export function TaskCockpitDiffTab({
  files,
  defaultFiles,
  filesIncludingHarness,
  selected,
  followLatest,
  includeHarnessFiles,
  workspaceRoot,
  onIncludeHarnessFilesChange,
  onSelect,
  onRevealFile,
  onOpenAgentDiffTab,
  onFollowLatestChange,
}: {
  files: CockpitSessionFile[];
  defaultFiles: CockpitSessionFile[];
  filesIncludingHarness: CockpitSessionFile[];
  selected: CockpitDiffSelection | null;
  followLatest: boolean;
  includeHarnessFiles: boolean;
  workspaceRoot: string | null;
  onIncludeHarnessFilesChange: (enabled: boolean) => void;
  onSelect: (selection: CockpitDiffSelection) => void;
  onRevealFile: (filePath: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
  onFollowLatestChange: (enabled: boolean) => void;
}) {
  const diffEditCount = countSessionFileEdits(files);
  const defaultDiffEditCount = countSessionFileEdits(defaultFiles);
  const allDiffEditCount = countSessionFileEdits(filesIncludingHarness);
  const hiddenHarnessEditCount = Math.max(0, allDiffEditCount - defaultDiffEditCount);
  const hiddenHarnessFileCount = Math.max(0, filesIncludingHarness.length - defaultFiles.length);

  return (
    <div className="task-cockpit-split-tab task-cockpit-diff-tab">
      <section className="task-cockpit-column task-cockpit-timeline-column">
        <div className="task-cockpit-diff-toolbar">
          <div className="task-cockpit-diff-toolbar-summary">
            Showing {diffEditCount} edit{diffEditCount === 1 ? "" : "s"} across {files.length} file
            {files.length === 1 ? "" : "s"}
          </div>
          <label
            className={`task-cockpit-diff-harness-toggle${includeHarnessFiles ? " active" : ""}`}
          >
            <input
              type="checkbox"
              checked={includeHarnessFiles}
              onChange={(event) => onIncludeHarnessFilesChange(event.currentTarget.checked)}
            />
            <span>
              Include harness/task-state edits
              {hiddenHarnessEditCount > 0
                ? ` (+${hiddenHarnessEditCount} edit${hiddenHarnessEditCount === 1 ? "" : "s"}, ${hiddenHarnessFileCount} file${hiddenHarnessFileCount === 1 ? "" : "s"})`
                : ""}
            </span>
          </label>
        </div>
        <CockpitSessionFileList
          files={files}
          selected={selected}
          onSelect={onSelect}
          onRevealFile={onRevealFile}
          onOpenAgentDiffTab={onOpenAgentDiffTab}
          workspaceRoot={workspaceRoot}
        />
      </section>
      <section className="task-cockpit-column task-cockpit-diff-column">
        <CockpitDiffPane
          selection={selected}
          files={files}
          followLatest={followLatest}
          onFollowLatestChange={onFollowLatestChange}
          workspaceRoot={workspaceRoot}
        />
      </section>
    </div>
  );
}
