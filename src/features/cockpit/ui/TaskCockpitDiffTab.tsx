import type {
  CockpitDiffSelection,
  CockpitSessionFile,
  EditRecord,
} from "../../../shared/cockpitFacts";
import { countSessionFileEdits } from "../domain/cockpit";
import { CockpitDiffPane } from "./CockpitDiffPane";
import { CockpitSessionFileList } from "./CockpitSessionFileList";

function DiffToolbarToggle({
  active,
  label,
  detail,
  title,
  onToggle,
}: {
  active: boolean;
  label: string;
  detail?: string;
  title: string;
  onToggle: () => void;
}) {
  const ariaLabel = detail ? `${label} ${detail}` : label;

  return (
    <button
      type="button"
      className={`task-cockpit-diff-toggle${active ? " active" : ""}`}
      aria-pressed={active}
      aria-label={ariaLabel}
      title={title}
      onClick={onToggle}
    >
      <span className="task-cockpit-diff-toggle-indicator" aria-hidden="true" />
      <span className="task-cockpit-diff-toggle-text">
        <span className="task-cockpit-diff-toggle-label">{label}</span>
        {detail ? <span className="task-cockpit-diff-toggle-detail">{detail}</span> : null}
      </span>
    </button>
  );
}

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
  const hiddenHarnessSummary =
    hiddenHarnessEditCount > 0
      ? `+${hiddenHarnessEditCount} edit${hiddenHarnessEditCount === 1 ? "" : "s"}, ${hiddenHarnessFileCount} file${hiddenHarnessFileCount === 1 ? "" : "s"}`
      : undefined;

  return (
    <div className="task-cockpit-split-tab task-cockpit-diff-tab">
      <section className="task-cockpit-column task-cockpit-timeline-column">
        <div className="task-cockpit-diff-toolbar">
          <div className="task-cockpit-diff-toolbar-summary">
            Showing {diffEditCount} edit{diffEditCount === 1 ? "" : "s"} across {files.length} file
            {files.length === 1 ? "" : "s"}
          </div>
          <div className="task-cockpit-diff-toggle-cluster" aria-label="Diff browsing controls">
            <DiffToolbarToggle
              active={includeHarnessFiles}
              label="Include harness/task-state edits"
              detail={hiddenHarnessSummary}
              title={
                includeHarnessFiles
                  ? "Harness and task-state edits are included"
                  : "Harness and task-state edits are hidden"
              }
              onToggle={() => onIncludeHarnessFilesChange(!includeHarnessFiles)}
            />
            <DiffToolbarToggle
              active={followLatest}
              label={followLatest ? "Following latest" : "Pinned"}
              title={followLatest ? "Following latest streamed diff" : "Manual diff pinned"}
              onToggle={() => onFollowLatestChange(!followLatest)}
            />
          </div>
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
        <CockpitDiffPane selection={selected} files={files} workspaceRoot={workspaceRoot} />
      </section>
    </div>
  );
}
