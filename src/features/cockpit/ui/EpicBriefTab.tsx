import { EmptyState } from "../../../sharedComponents";
import { makeTaskArtifactTab } from "../domain/taskCockpitShell";
import { MarkdownArtifactPreview, type MarkdownLinkHandler } from "./TaskCockpitArtifactPanes";

export function EpicBriefTab({
  path,
  options,
  content,
  missing,
  error,
  select,
  onOpen,
  onOpenMarkdownLink,
}: {
  path: string;
  options: string[];
  content: string | null;
  missing: boolean;
  error: string | null;
  select: (next: string) => void;
  onOpen: (path: string) => void;
  onOpenMarkdownLink: MarkdownLinkHandler;
}) {
  const tab = makeTaskArtifactTab("epic-brief", path, content, "Brief");
  if (!tab) return null;
  const choices = missing ? [path, ...options] : options;
  return (
    <>
      <header className="epic-brief-document-header">
        {choices.length > 1 ? (
          <label className="epic-brief-picker">
            <select
              aria-label="Feature brief"
              value={path}
              onChange={(event) => select(event.target.value)}
            >
              {choices.map((choice) => (
                <option key={choice} value={choice} disabled={missing && choice === path}>
                  {choice.split("/").at(-1)}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span title={tab.name}>{tab.name}</span>
        )}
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
