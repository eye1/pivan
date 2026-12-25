import { EmptyState } from "../../../sharedComponents";
import { makeTaskArtifactTab } from "../domain/taskCockpitShell";
import { MarkdownArtifactPreview, type MarkdownLinkHandler } from "./TaskCockpitArtifactPanes";

export function EpicBriefTab({
  path,
  content,
  missing,
  error,
  onOpen,
  onOpenMarkdownLink,
}: {
  path: string;
  content: string | null;
  missing: boolean;
  error: string | null;
  onOpen: (path: string) => void;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  const tab = makeTaskArtifactTab("epic-brief", path, content, "Brief");
  if (!tab) return null;
  return (
    <>
      <header className="epic-brief-document-header">
        <span title={tab.name}>{tab.name}</span>
        <button
          type="button"
          className="secondary-button compact-button"
          disabled={missing}
          onClick={() => onOpen(path)}
        >
          Open in editor
        </button>
      </header>
      {missing ? (
        <EmptyState title="Brief missing" body="This brief is no longer at this path." />
      ) : error ? (
        <EmptyState title="Couldn't read this brief" body={error} />
      ) : content !== null ? (
        <MarkdownArtifactPreview
          tab={tab}
          content={content}
          onOpenMarkdownLink={onOpenMarkdownLink}
        />
      ) : (
        <p role="status">Loading brief…</p>
      )}
    </>
  );
}
