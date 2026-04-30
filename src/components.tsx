import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { OpenTab, TaskSummary } from "./types";
import { compactStatus, isExternalUrl, resolveMarkdownAssetUrl, statusToneClass } from "./parsers";

// ---------------------------------------------------------------------------
// EmptyState
// ---------------------------------------------------------------------------

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty-state">
      <div className="empty-title">{title}</div>
      <p>{body}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// TaskStatusBadge + TaskProgressBar
// ---------------------------------------------------------------------------

export function TaskStatusBadge({ task }: { task: TaskSummary }) {
  return <span className={`task-status-badge ${statusToneClass(task.statusText)}`}>{compactStatus(task.statusText)}</span>;
}

export function TaskProgressBar({
  task,
  percent: explicitPercent,
  progressText,
}: {
  task?: TaskSummary;
  percent?: number;
  progressText?: string | null;
}) {
  const percent = explicitPercent ?? task?.progressPercent ?? 0;
  const label = progressText ?? task?.progressText ?? `${percent}%`;
  return (
    <span className="task-progress" aria-label={label}>
      <span className="task-progress-fill" style={{ width: `${percent}%` }} />
    </span>
  );
}

// ---------------------------------------------------------------------------
// MarkdownContent + WorkspaceMarkdownImage
// ---------------------------------------------------------------------------

export function MarkdownContent({
  tab,
  content,
  onOpenMarkdownLink,
}: {
  tab: OpenTab;
  content: string;
  onOpenMarkdownLink: (href: string | undefined) => void;
}) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        a: ({ href, children }) => (
          <button type="button" className="markdown-link-button" onClick={() => onOpenMarkdownLink(href)}>
            {children}
          </button>
        ),
        img: ({ src, alt }) => <WorkspaceMarkdownImage baseFilePath={tab.path} src={src} alt={alt} />,
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

// ---------------------------------------------------------------------------
// CopyToast
// ---------------------------------------------------------------------------

export function CopyToast({ message, onClear }: { message: string | null; onClear: () => void }) {
  const stableOnClear = useCallback(onClear, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!message) return;
    const id = window.setTimeout(stableOnClear, 2000);
    return () => window.clearTimeout(id);
  }, [message, stableOnClear]);
  if (!message) return null;
  return <div className="copy-toast">{message}</div>;
}

export function WorkspaceMarkdownImage({
  baseFilePath,
  src,
  alt,
}: {
  baseFilePath: string;
  src: string | undefined;
  alt: string | undefined;
}) {
  const resolvedSrc = useMemo(() => resolveMarkdownAssetUrl(baseFilePath, src), [baseFilePath, src]);
  const [assetUrl, setAssetUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;

    if (!resolvedSrc) {
      setAssetUrl(null);
      return;
    }

    if (isExternalUrl(resolvedSrc)) {
      setAssetUrl(resolvedSrc);
      return;
    }

    void invoke<string>("read_workspace_asset_data_url", { path: resolvedSrc })
      .then((url) => { if (!cancelled) setAssetUrl(url); })
      .catch(() => { if (!cancelled) setAssetUrl(null); });

    return () => { cancelled = true; };
  }, [resolvedSrc]);

  return assetUrl ? <img src={assetUrl} alt={alt ?? ""} /> : <span>{alt ?? src ?? ""}</span>;
}
