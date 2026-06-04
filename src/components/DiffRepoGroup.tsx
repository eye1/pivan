import { useMemo } from "react";
import { isNewGitStatus } from "../parsers";
import type { GitChangedFile, GitRepoStatus } from "../types";
import { useCommitAndPushAction } from "../hooks/useCommitAndPushAction";
import { DiffFileListItem } from "./DiffFileListItem";

function formatTrackingSummary(repoStatus: GitRepoStatus): string | null {
  const parts: string[] = [];
  if (repoStatus.upstream) parts.push(`tracks ${repoStatus.upstream}`);
  if (repoStatus.aheadBy && repoStatus.aheadBy > 0) parts.push(`↑${repoStatus.aheadBy}`);
  if (repoStatus.behindBy && repoStatus.behindBy > 0) parts.push(`↓${repoStatus.behindBy}`);
  return parts.length > 0 ? parts.join(" ") : null;
}

export function DiffRepoGroup({
  label,
  repoStatus,
  selectedDiffPath,
  isExpanded,
  showCommitAction,
  onToggleExpanded,
  onOpenDiff,
  onRevealFile,
  onCommitAndPush,
}: {
  label: string;
  repoStatus: GitRepoStatus;
  selectedDiffPath: string | null;
  isExpanded: boolean;
  showCommitAction: boolean;
  onToggleExpanded: () => void;
  onOpenDiff: (file: GitChangedFile) => void;
  onRevealFile?: (file: GitChangedFile) => void;
  onCommitAndPush: () => Promise<string>;
}) {
  const groupedFiles = useMemo(
    () => ({
      changed: repoStatus.files.filter((file) => !isNewGitStatus(file.status)),
      added: repoStatus.files.filter((file) => isNewGitStatus(file.status)),
    }),
    [repoStatus.files],
  );

  const { isCommittingAll, commitNotice, handleCommitAndPushAll } =
    useCommitAndPushAction(onCommitAndPush);
  const trackingSummary = formatTrackingSummary(repoStatus);

  return (
    <section className={`diff-repo-group${isExpanded ? " expanded" : " collapsed"}`}>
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
                {repoStatus.branch ? (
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
          <button
            className={
              isCommittingAll
                ? "secondary-button compact-button diff-commit-button in-progress"
                : "secondary-button compact-button diff-commit-button"
            }
            onClick={() => {
              void handleCommitAndPushAll();
            }}
            disabled={isCommittingAll || repoStatus.files.length === 0}
            title={`Commit and push changes in ${label}`}
          >
            {isCommittingAll ? (
              <span className="diff-commit-button-label">
                <span className="button-spinner" aria-hidden="true" /> Committing…
              </span>
            ) : (
              "⬆"
            )}
          </button>
        ) : null}
      </div>
      {commitNotice ? (
        <div className={`diff-status-note ${commitNotice.tone}`}>{commitNotice.message}</div>
      ) : null}
      <div className="diff-repo-path" title={repoStatus.repoRoot}>
        {repoStatus.repoRoot}
      </div>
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
                    />
                  ))}
                </ul>
              )}
            </section>
          </div>
        </div>
      ) : null}
    </section>
  );
}
