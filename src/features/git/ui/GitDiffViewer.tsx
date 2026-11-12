import { EmptyState } from "../../../sharedComponents";
import { ReadOnlyDiffViewer } from "../../../shared/ui/ReadOnlyDiffViewer";
import { inferLanguage } from "../../../parsers/path-helpers";
import type { GitPreview } from "../../../types/gitPreview";
import { GitImagePreview } from "./GitImagePreview";

export function GitDiffViewer({
  selectedDiffPath,
  originalContent,
  modifiedContent,
  diffNotice,
  isLoadingDiff,
  isActive,
  preview,
}: {
  selectedDiffPath: string | null;
  originalContent: string | null;
  modifiedContent: string | null;
  diffNotice: string | null;
  isLoadingDiff: boolean;
  isActive: boolean;
  preview: GitPreview | null;
}) {
  const selectedDiffLanguage = selectedDiffPath ? inferLanguage(selectedDiffPath) : "plaintext";

  if (!isActive) {
    return <div className="diff-viewer-pane diff-viewer-pane--inactive" />;
  }

  const hasLoadedComparison = originalContent !== null && modifiedContent !== null;
  return isLoadingDiff && !hasLoadedComparison ? (
    <EmptyState title="Loading diff" body="Preparing HEAD vs working-tree comparison…" />
  ) : selectedDiffPath ? (
    <div className="diff-viewer-pane">
      {diffNotice ? (
        <div className="diff-meta-row">
          <span className="muted-note">{diffNotice}</span>
        </div>
      ) : null}
      <div className="editor-pane diff-editor-pane">
        {preview ? (
          <GitImagePreview key={selectedDiffPath} preview={preview} path={selectedDiffPath} />
        ) : (
          <ReadOnlyDiffViewer
            key={`git-diff:${selectedDiffPath}`}
            original={originalContent ?? ""}
            modified={modifiedContent ?? ""}
            splitView={false}
            className="read-only-diff-viewer--git-wrap"
            testId="git-read-only-diff-viewer"
            enableSyntaxHighlight
            syntaxHighlightLanguage={selectedDiffLanguage}
          />
        )}
      </div>
    </div>
  ) : (
    <EmptyState
      title="Pick a changed file"
      body="Select a file from the left to inspect its diff against HEAD."
    />
  );
}
