import type {
  CockpitDiffCategory,
  CockpitDiffFilters,
  CockpitDiffSelection,
  CockpitSessionFile,
  EditRecord,
} from "../../../shared/cockpitFacts";
import { countSessionFileEdits } from "../domain/cockpit";
import { CockpitDiffPane } from "./CockpitDiffPane";
import { CockpitSessionFileList } from "./CockpitSessionFileList";

const CATEGORIES: { category: CockpitDiffCategory; label: string; title: string }[] = [
  { category: "worktree", label: "Worktree", title: "Captured task-worktree edits" },
  { category: "scratch", label: "Scratch", title: "Captured task scratch edits" },
  {
    category: "taskHarness",
    label: "Task harness",
    title: "Captured workspace task and harness edits",
  },
];

export function TaskCockpitDiffTab({
  files,
  selected,
  filters,
  rootStatus,
  workspaceRoot,
  onCategoryToggle,
  onSelect,
  onRevealFile,
  onOpenAgentDiffTab,
}: {
  files: CockpitSessionFile[];
  selected: CockpitDiffSelection | null;
  filters: CockpitDiffFilters;
  rootStatus: "ready" | "loading" | "unavailable";
  workspaceRoot: string | null;
  onCategoryToggle: (category: CockpitDiffCategory) => void;
  onSelect: (selection: CockpitDiffSelection) => void;
  onRevealFile: (filePath: string) => void;
  onOpenAgentDiffTab: (path: string, edits: EditRecord[]) => void;
}) {
  const diffEditCount = countSessionFileEdits(files);
  const anyEnabled = Object.values(filters).some(Boolean);
  // Never render a hidden file while the selection reconciliation effect catches up.
  const visibleSelection = files.some((file) => file.path === selected?.path) ? selected : null;
  return (
    <div className="task-cockpit-split-tab task-cockpit-diff-tab">
      <section className="task-cockpit-column task-cockpit-timeline-column">
        <div className="task-cockpit-diff-toolbar">
          <div className="task-cockpit-diff-toolbar-summary">
            {diffEditCount} captured edit{diffEditCount === 1 ? "" : "s"} across {files.length} file
            {files.length === 1 ? "" : "s"}
          </div>
          <div
            className="task-cockpit-diff-toggle-cluster"
            role="group"
            aria-label="Diff categories"
          >
            {CATEGORIES.map(({ category, label, title }) => (
              <button
                key={category}
                type="button"
                className={`task-cockpit-diff-toggle${filters[category] ? " active" : ""}`}
                aria-pressed={filters[category]}
                title={title}
                onClick={() => onCategoryToggle(category)}
              >
                <span className="task-cockpit-diff-toggle-indicator" aria-hidden="true" />
                <span className="task-cockpit-diff-toggle-label">{label}</span>
              </button>
            ))}
          </div>
          {filters.worktree && rootStatus !== "ready" ? (
            <div className="task-cockpit-diff-toolbar-summary" role="status">
              {rootStatus === "loading"
                ? "Worktree root loading…"
                : "Worktree root unavailable; source aliases still shown."}
            </div>
          ) : null}
        </div>
        {files.length === 0 ? (
          <div className="task-cockpit-empty">
            {anyEnabled
              ? "No captured edits in enabled categories."
              : "Select a category to show captured edits."}
          </div>
        ) : (
          <CockpitSessionFileList
            files={files}
            selected={visibleSelection}
            onSelect={onSelect}
            onRevealFile={onRevealFile}
            onOpenAgentDiffTab={onOpenAgentDiffTab}
            workspaceRoot={workspaceRoot}
          />
        )}
      </section>
      <section className="task-cockpit-column task-cockpit-diff-column">
        <CockpitDiffPane selection={visibleSelection} files={files} workspaceRoot={workspaceRoot} />
      </section>
    </div>
  );
}
