import { useMemo, useState, type MouseEvent as ReactMouseEvent, type Ref } from "react";
import {
  dirnamePath,
  isImagePath,
  isNewGitStatus,
  isTextPreviewPath,
} from "../../../parsers/path-helpers";
import type { GitChangedFile, GitRepoStatus } from "../../../shared/git";
import { formatError } from "../../../lib/format";
import { useCommitAndPushAction } from "../hooks/useCommitAndPushAction";
import { useFileContextMenu } from "../../workspace/hooks/useFileContextMenu";
import { DiffFileListItem } from "./DiffFileListItem";
import { compareChangedFilePaths } from "../domain/changedFileOrder";
import { FileContextMenu, type FileContextMenuHandlers } from "../../workspace/ui/FileContextMenu";

const DEFAULT_SELECTED_COMMIT_MESSAGE = "wip: commit selected harness files";

function formatTrackingSummary(repoStatus: GitRepoStatus): string | null {
  const parts: string[] = [];
  if (repoStatus.upstream) parts.push(`tracks ${repoStatus.upstream}`);
  if (repoStatus.aheadBy && repoStatus.aheadBy > 0) parts.push(`↑${repoStatus.aheadBy}`);
  if (repoStatus.behindBy && repoStatus.behindBy > 0) parts.push(`↓${repoStatus.behindBy}`);
  return parts.length > 0 ? parts.join(" ") : null;
}

function normalizedGitStatus(file: GitChangedFile): string {
  return file.status.trim();
}

function statusLabel(file: GitChangedFile): string {
  const status = normalizedGitStatus(file);
  if (status === "??") return "new";
  if (status === "A") return "added";
  if (status === "D") return "deleted";
  if (status === "M") return "modified";
  if (status === "R") return "renamed";
  return status || "changed";
}

function canDeleteDiffFile(file: GitChangedFile): boolean {
  return normalizedGitStatus(file) !== "D";
}

export function DiffRepoGroup({
  groupRef,
  label,
  repoStatus,
  selectedDiffPath,
  isExpanded,
  showCommitAction,
  onToggleExpanded,
  onOpenDiff,
  onRevealFile,
  onCommitAndPush,
  onCommitSelected,
  fileContextMenuHandlers,
}: {
  groupRef?: Ref<HTMLElement>;
  label: string;
  repoStatus: GitRepoStatus;
  selectedDiffPath: string | null;
  isExpanded: boolean;
  showCommitAction: boolean;
  onToggleExpanded: () => void;
  onOpenDiff: (file: GitChangedFile) => void;
  onRevealFile?: (file: GitChangedFile) => void;
  onCommitAndPush: () => Promise<string>;
  onCommitSelected?: (paths: string[], message: string) => Promise<string>;
  fileContextMenuHandlers?: FileContextMenuHandlers;
}) {
  const groupedFiles = useMemo(() => {
    const byName = (left: GitChangedFile, right: GitChangedFile) =>
      compareChangedFilePaths(left.repoRelativePath, right.repoRelativePath);
    return {
      changed: repoStatus.files.filter((file) => !isNewGitStatus(file.status)).sort(byName),
      added: repoStatus.files.filter((file) => isNewGitStatus(file.status)).sort(byName),
    };
  }, [repoStatus.files]);

  const { isCommittingAll, commitNotice, handleCommitAndPushAll } =
    useCommitAndPushAction(onCommitAndPush);
  const [selectedModalOpen, setSelectedModalOpen] = useState(false);
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set());
  const [selectedCommitMessage, setSelectedCommitMessage] = useState(
    DEFAULT_SELECTED_COMMIT_MESSAGE,
  );
  const [selectedCommitError, setSelectedCommitError] = useState<string | null>(null);
  const [selectedCommitNotice, setSelectedCommitNotice] = useState<string | null>(null);
  const [isCommittingSelected, setIsCommittingSelected] = useState(false);
  const { contextMenu, openFileContextMenu, closeFileContextMenu } = useFileContextMenu();
  const trackingSummary = formatTrackingSummary(repoStatus);
  const activeNotice = selectedCommitNotice
    ? { tone: "success" as const, message: selectedCommitNotice }
    : commitNotice;
  const selectedFiles = repoStatus.files.filter((file) => selectedPaths.has(file.path));
  const selectedCount = selectedFiles.length;
  const allSelected = repoStatus.files.length > 0 && selectedCount === repoStatus.files.length;
  const partiallySelected = selectedCount > 0 && !allSelected;
  const trimmedSelectedMessage = selectedCommitMessage.trim();
  const canCommitSelected =
    selectedCount > 0 && trimmedSelectedMessage.length > 0 && !isCommittingSelected;

  const openSelectedCommitModal = () => {
    setSelectedPaths(new Set(repoStatus.files.map((file) => file.path)));
    setSelectedCommitMessage(DEFAULT_SELECTED_COMMIT_MESSAGE);
    setSelectedCommitError(null);
    setSelectedCommitNotice(null);
    setSelectedModalOpen(true);
  };

  const toggleSelectedPath = (path: string) => {
    setSelectedCommitError(null);
    setSelectedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) {
        next.delete(path);
      } else {
        next.add(path);
      }
      return next;
    });
  };

  const openDiffFileContextMenu = (
    file: GitChangedFile,
    event: ReactMouseEvent<HTMLButtonElement>,
  ) => {
    if (!fileContextMenuHandlers) {
      return;
    }
    openFileContextMenu({
      x: event.clientX,
      y: event.clientY,
      createParentPath: dirnamePath(file.path),
      deleteParentPath: dirnamePath(file.path),
      targetPath: file.path,
      targetKind: "file",
      canDelete: canDeleteDiffFile(file),
      canOpenInPivan:
        !normalizedGitStatus(file).includes("D") &&
        (isImagePath(file.path) || isTextPreviewPath(file.path)),
    });
  };

  const handleSelectedCommit = async () => {
    if (!onCommitSelected || isCommittingSelected) return;
    if (selectedCount === 0) {
      setSelectedCommitError("Choose at least one changed file to commit.");
      return;
    }
    if (!trimmedSelectedMessage) {
      setSelectedCommitError("Enter a commit message.");
      return;
    }

    setIsCommittingSelected(true);
    setSelectedCommitError(null);
    try {
      const result = await onCommitSelected(
        selectedFiles.map((file) => file.path),
        trimmedSelectedMessage,
      );
      setSelectedCommitNotice(result);
      setSelectedModalOpen(false);
    } catch (error) {
      setSelectedCommitError(formatError(error, "commit selected files"));
    } finally {
      setIsCommittingSelected(false);
    }
  };

  return (
    <section ref={groupRef} className={`diff-repo-group${isExpanded ? " expanded" : " collapsed"}`}>
      <div className="diff-repo-group-header">
        <button
          type="button"
          className="diff-repo-toggle"
          onClick={onToggleExpanded}
          aria-expanded={isExpanded}
          title={isExpanded ? `Collapse ${label}` : `Expand ${label}`}
        >
          <span className="diff-repo-toggle-main">
            <span className="diff-repo-chevron" aria-hidden="true">
              {isExpanded ? "▾" : "▸"}
            </span>
            <span className="diff-repo-title-block">
              <span className="section-title no-margin">{label}</span>
              <span className="diff-repo-summary">
                <span className="diff-repo-pill">{repoStatus.files.length} files</span>
                {groupedFiles.changed.length > 0 ? (
                  <span className="diff-repo-pill muted">
                    {groupedFiles.changed.length} changed
                  </span>
                ) : null}
                {groupedFiles.added.length > 0 ? (
                  <span className="diff-repo-pill accent">{groupedFiles.added.length} new</span>
                ) : null}
                <span className={`diff-repo-kind ${repoStatus.rootKind}`}>
                  {repoStatus.rootKindLabel}
                </span>
                {repoStatus.branch && repoStatus.rootKind !== "feature-worktree" ? (
                  <span className="diff-repo-branch">{repoStatus.branch}</span>
                ) : null}
                {trackingSummary ? (
                  <span className="diff-repo-pill muted">{trackingSummary}</span>
                ) : null}
              </span>
            </span>
          </span>
        </button>
        {showCommitAction ? (
          <div className="diff-commit-actions" aria-label={`Commit actions for ${label}`}>
            {onCommitSelected ? (
              <button
                type="button"
                className={
                  isCommittingSelected
                    ? "secondary-button compact-button diff-commit-button in-progress"
                    : "secondary-button compact-button diff-commit-button"
                }
                onClick={openSelectedCommitModal}
                disabled={isCommittingAll || isCommittingSelected || repoStatus.files.length === 0}
                title={`Commit selected files in ${label}`}
                aria-label={`Commit selected files in ${label}`}
              >
                {isCommittingSelected ? (
                  <span className="diff-commit-button-label">
                    <span className="button-spinner" aria-hidden="true" /> Selected…
                  </span>
                ) : (
                  "☑"
                )}
              </button>
            ) : null}
            <button
              type="button"
              className={
                isCommittingAll
                  ? "secondary-button compact-button diff-commit-button in-progress"
                  : "secondary-button compact-button diff-commit-button"
              }
              onClick={() => {
                setSelectedCommitNotice(null);
                void handleCommitAndPushAll();
              }}
              disabled={isCommittingAll || isCommittingSelected || repoStatus.files.length === 0}
              title={`Commit and push all changes in ${label}`}
              aria-label={`Commit and push all changes in ${label}`}
            >
              {isCommittingAll ? (
                <span className="diff-commit-button-label">
                  <span className="button-spinner" aria-hidden="true" /> Committing…
                </span>
              ) : (
                "⬆"
              )}
            </button>
          </div>
        ) : null}
      </div>
      {activeNotice ? (
        <div className={`diff-status-note ${activeNotice.tone}`}>{activeNotice.message}</div>
      ) : null}
      {isExpanded ? (
        <div className="diff-repo-group-body">
          <div className="diff-file-groups compact">
            <section>
              <div className="section-title diff-subsection-title">Changed</div>
              {groupedFiles.changed.length === 0 ? (
                <div className="muted-note">No changed files.</div>
              ) : (
                <ul className="tree-list">
                  {groupedFiles.changed.map((file) => (
                    <DiffFileListItem
                      key={file.path}
                      file={file}
                      selectedDiffPath={selectedDiffPath}
                      onOpenDiff={onOpenDiff}
                      onRevealFile={onRevealFile}
                      onOpenContextMenu={
                        fileContextMenuHandlers ? openDiffFileContextMenu : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </section>
            <section>
              <div className="section-title diff-subsection-title">New files</div>
              {groupedFiles.added.length === 0 ? (
                <div className="muted-note">No new files.</div>
              ) : (
                <ul className="tree-list">
                  {groupedFiles.added.map((file) => (
                    <DiffFileListItem
                      key={file.path}
                      file={file}
                      selectedDiffPath={selectedDiffPath}
                      onOpenDiff={onOpenDiff}
                      onRevealFile={onRevealFile}
                      onOpenContextMenu={
                        fileContextMenuHandlers ? openDiffFileContextMenu : undefined
                      }
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}
      {contextMenu && fileContextMenuHandlers ? (
        <FileContextMenu
          menu={contextMenu}
          handlers={fileContextMenuHandlers}
          onClose={closeFileContextMenu}
        />
      ) : null}
      {selectedModalOpen ? (
        <div className="modal-backdrop" role="presentation">
          <div
            className="modal-card selected-commit-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="selected-commit-title"
          >
            <h2 id="selected-commit-title" className="modal-title">
              Commit selected harness files
            </h2>
            <p className="modal-help-text">
              Choose the changed files to include. Unselected harness files remain dirty after the
              commit and push.
            </p>
            <label className="modal-label">
              Commit message
              <input
                className="modal-input"
                value={selectedCommitMessage}
                onChange={(event) => {
                  setSelectedCommitMessage(event.target.value);
                  setSelectedCommitError(null);
                }}
                disabled={isCommittingSelected}
              />
            </label>
            <label className="selected-commit-master">
              <input
                type="checkbox"
                checked={allSelected}
                aria-checked={partiallySelected ? "mixed" : allSelected}
                ref={(input) => {
                  if (input) input.indeterminate = partiallySelected;
                }}
                onChange={() => {
                  setSelectedCommitError(null);
                  setSelectedPaths(
                    allSelected ? new Set() : new Set(repoStatus.files.map((file) => file.path)),
                  );
                }}
                disabled={isCommittingSelected || repoStatus.files.length === 0}
              />
              Select all
            </label>
            <div className="selected-commit-file-list" aria-label="Changed harness files">
              {repoStatus.files.map((file) => (
                <label key={file.path} className="selected-commit-file-row">
                  <input
                    type="checkbox"
                    checked={selectedPaths.has(file.path)}
                    onChange={() => toggleSelectedPath(file.path)}
                    disabled={isCommittingSelected}
                  />
                  <span className="selected-commit-status">{statusLabel(file)}</span>
                  <span className="selected-commit-path">{file.repoRelativePath}</span>
                </label>
              ))}
            </div>
            <p className="modal-help-text">{selectedCount} selected</p>
            {selectedCommitError ? <p className="modal-error">{selectedCommitError}</p> : null}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button compact-button"
                onClick={() => setSelectedModalOpen(false)}
                disabled={isCommittingSelected}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button compact-button"
                onClick={() => {
                  void handleSelectedCommit();
                }}
                disabled={!canCommitSelected}
              >
                {isCommittingSelected ? "Committing…" : "Commit selected"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
