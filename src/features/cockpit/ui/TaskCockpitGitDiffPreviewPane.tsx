import { memo } from "react";
import type { GitPreview } from "../../../types/gitPreview";
import { GitImagePreview } from "../../git/ui/GitImagePreview";
import type { GitChangedFile } from "../../../shared/git";
import { inferLanguage } from "../../../parsers/path-helpers";
import { EmptyState } from "../../../sharedComponents";
import { ReadOnlyDiffViewer } from "../../../shared/ui/ReadOnlyDiffViewer";

// Freshness/selection chrome changes must not recompute an unchanged wide diff.
const ComparisonDiffViewer = memo(ReadOnlyDiffViewer);

export function TaskCockpitGitDiffPreviewPane({
  selectedFile,
  originalContent,
  preview,
  modifiedContent,
  diffNotice,
  isLoadingDiff,
  comparisonLabel = "HEAD vs working-tree",
  comparisonIdentity,
  reviewStatus,
  provenance,
  unavailableReason,
}: {
  selectedFile: GitChangedFile | null;
  originalContent: string | null;
  preview?: GitPreview | null;
  modifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  comparisonLabel?: string;
  comparisonIdentity?: string;
  reviewStatus?: string;
  provenance?: string;
  unavailableReason?: string;
}) {
  if (!selectedFile) {
    return (
      <EmptyState
        title={unavailableReason ? "Comparison no longer available" : "Pick a changed file"}
        body={
          unavailableReason ??
          `Select a task git file from the left to inspect its ${comparisonLabel} diff here.`
        }
      />
    );
  }

  if (isLoadingDiff && !preview && originalContent === null && modifiedContent === null) {
    return <EmptyState title="Loading diff" body={`Preparing ${comparisonLabel} comparison…`} />;
  }

  const hasLoadedContent = originalContent !== null || modifiedContent !== null;
  const filename = selectedFile.repoRelativePath.split("/").pop() ?? selectedFile.repoRelativePath;
  const selectedDiffLanguage = inferLanguage(selectedFile.path);

  return (
    <div className="task-cockpit-git-diff-pane">
      <div className="task-cockpit-diff-meta">
        <div>
          <div className="task-cockpit-diff-title">{filename}</div>
          <div className="task-cockpit-diff-subtitle">
            {selectedFile.repoRelativePath} · {selectedFile.status || "changed"}
          </div>
        </div>
      </div>
      {reviewStatus !== undefined ? (
        <div className="task-cockpit-review-status" role="status">
          <span title={provenance}>{provenance}</span>
          <span>{reviewStatus}</span>
        </div>
      ) : null}
      {diffNotice ? (
        <div className="task-cockpit-git-diff-notice" role="note">
          {diffNotice}
        </div>
      ) : null}
      {preview ? (
        <GitImagePreview key={selectedFile.path} preview={preview} path={selectedFile.path} />
      ) : hasLoadedContent ? (
        <div className="editor-pane diff-editor-pane">
          <ComparisonDiffViewer
            key={`cockpit-git-diff:${comparisonIdentity ?? selectedFile.path}`}
            original={originalContent ?? ""}
            modified={modifiedContent ?? ""}
            splitView={false}
            className="read-only-diff-viewer--git-wrap"
            testId="cockpit-git-read-only-diff-viewer"
            enableSyntaxHighlight
            syntaxHighlightLanguage={selectedDiffLanguage}
          />
        </div>
      ) : (
        <EmptyState
          title="Diff not loaded"
          body={
            diffNotice ??
            (comparisonIdentity
              ? reviewStatus || `Refresh Git to prepare the inline ${comparisonLabel} diff.`
              : `Select the file again or refresh Git to prepare the inline ${comparisonLabel} diff.`)
          }
        />
      )}
    </div>
  );
}
