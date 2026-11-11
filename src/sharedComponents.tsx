import { useEffect, useMemo, useState } from "react";
import type { Components } from "react-markdown";
import { MermaidPreview } from "./shared/ui/MermaidPreview";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { OpenTab } from "./shared/editorTabs";
import type { TaskSummary } from "./types";
import { compactStatus, statusToneClass } from "./parsers/status-helpers";
import { isExternalUrl, resolveMarkdownPath } from "./parsers/path-helpers";
import { readWorkspaceAssetDataUrl } from "./services/workspace";

// EmptyState

export function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="empty-state">
      <div className="empty-title">{title}</div>
      <p>{body}</p>
    </div>
  );
}

// TaskStatusBadge + TaskProgressBar

export function TaskStatusBadge({ task }: { task: TaskSummary }) {
  return (
    <span className={`task-status-badge ${statusToneClass(task.statusText)}`}>
      {compactStatus(task.statusText)}
    </span>
  );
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

// MarkdownContent + WorkspaceMarkdownImage

const MarkdownPre: Components["pre"] = ({ node, children, ...props }) => {
  const code = node?.children[0];
  if (
    code?.type === "element" &&
    code.tagName === "code" &&
    Array.isArray(code.properties.className) &&
    code.properties.className.includes("language-mermaid")
  ) {
    const source = code.children
      .map((child) => (child.type === "text" ? child.value : ""))
      .join("");
    return <MermaidPreview source={source} />;
  }
  return <pre {...props}>{children}</pre>;
};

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
        pre: MarkdownPre,
        a: ({ href, children }) => (
          <button
            type="button"
            className="markdown-link-button"
            onClick={() => onOpenMarkdownLink(href)}
          >
            {children}
          </button>
        ),
        img: ({ src, alt }) =>
          tab.kind === "built-in" ? (
            <span>{alt}</span>
          ) : (
            <WorkspaceMarkdownImage baseFilePath={tab.path} src={src} alt={alt} />
          ),
      }}
    >
      {content}
    </ReactMarkdown>
  );
}

function WorkspaceMarkdownImage({
  baseFilePath,
  src,
  alt,
}: {
  baseFilePath: string;
  src: string | undefined;
  alt: string | undefined;
}) {
  const resolvedSrc = useMemo(() => resolveMarkdownPath(baseFilePath, src), [baseFilePath, src]);
  const [assetUrl, setAssetUrl] = useState<string | null>(null);

  // Derive assetUrl for null/external cases in render; effect only handles async workspace reads
  useEffect(() => {
    if (!resolvedSrc || isExternalUrl(resolvedSrc)) return;
    let cancelled = false;
    void readWorkspaceAssetDataUrl(resolvedSrc)
      .then((url) => {
        if (!cancelled) setAssetUrl(url);
      })
      .catch(() => {
        if (!cancelled) setAssetUrl(null);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedSrc]);

  const derivedUrl: string | null = !resolvedSrc
    ? null
    : isExternalUrl(resolvedSrc)
      ? resolvedSrc
      : assetUrl;
  return derivedUrl ? <img src={derivedUrl} alt={alt ?? ""} /> : <span>{alt ?? src ?? ""}</span>;
}
