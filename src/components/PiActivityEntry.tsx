import React from "react";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiReadFileReference } from "./PiReadFileReference";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { formatToolResultMeta, getToolDisplayInfo } from "../lib/pi";
import { StreamingToolCallCard } from "./StreamingToolCallCard";

// ── Simple Pi markdown renderer ──

export type PiMarkdownLinkHandler = (href: string | undefined) => void;

function hasUnsafeProtocol(href: string) {
  return (
    /^[a-z][a-z0-9+.-]*:/i.test(href) && !/^https?:\/\//i.test(href) && !/^file:\/\//i.test(href)
  );
}

function SafeLink({
  href,
  children,
  onOpenMarkdownLink,
}: {
  href: string;
  children: React.ReactNode;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
}) {
  const trimmedHref = href.trim();
  if (!trimmedHref || trimmedHref.startsWith("#") || hasUnsafeProtocol(trimmedHref)) {
    return <span className="pi-safelink">{children}</span>;
  }

  return (
    <button
      type="button"
      className="markdown-link-button pi-markdown-link-button"
      onClick={() => onOpenMarkdownLink?.(trimmedHref)}
    >
      {children}
    </button>
  );
}

function splitRawUrlMatch(rawUrl: string) {
  const trailingPunctuationMatch = /[.,;:!?]+$/.exec(rawUrl);
  const trailingPunctuation = trailingPunctuationMatch?.[0] ?? "";
  return {
    href: trailingPunctuation ? rawUrl.slice(0, -trailingPunctuation.length) : rawUrl,
    trailingPunctuation,
  };
}

function renderInlineMarkdown(
  text: string,
  onOpenMarkdownLink?: PiMarkdownLinkHandler,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)]+)\)|(https?:\/\/[^\s<>()]+))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) nodes.push(text.slice(lastIndex, match.index));
    const key = `${match.index}:${match[0]}`;
    if (match[2]) nodes.push(<strong key={key}>{match[2]}</strong>);
    else if (match[3]) nodes.push(<code key={key}>{match[3]}</code>);
    else if (match[4] && match[5]) {
      nodes.push(
        <SafeLink key={key} href={match[5]} onOpenMarkdownLink={onOpenMarkdownLink}>
          {match[4]}
        </SafeLink>,
      );
    } else if (match[6]) {
      const { href, trailingPunctuation } = splitRawUrlMatch(match[6]);
      nodes.push(
        <SafeLink key={key} href={href} onOpenMarkdownLink={onOpenMarkdownLink}>
          {href}
        </SafeLink>,
      );
      if (trailingPunctuation) nodes.push(trailingPunctuation);
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function SimplePiMarkdown({
  text,
  onOpenMarkdownLink,
}: {
  text: string;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
}) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[][] = [];
  let codeBlock: string[] | null = null;

  function flushList() {
    if (listItems.length === 0) return;
    const key = `list:${blocks.length}`;
    blocks.push(
      <ul key={key}>
        {listItems.map((item, index) => (
          <li key={index}>{item}</li>
        ))}
      </ul>,
    );
    listItems = [];
  }

  function flushCodeBlock() {
    if (!codeBlock) return;
    const key = `code:${blocks.length}`;
    blocks.push(
      <pre key={key} className="pi-entry-pre pi-entry-markdown-code">
        {codeBlock.join("\n")}
      </pre>,
    );
    codeBlock = null;
  }

  lines.forEach((line, index) => {
    if (/^\s*```/.test(line)) {
      flushList();
      if (codeBlock) flushCodeBlock();
      else codeBlock = [];
      return;
    }

    if (codeBlock) {
      codeBlock.push(line);
      return;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^\s*[-*+]\s+(.+)$/.exec(line);
    if (bullet) {
      listItems.push(renderInlineMarkdown(bullet[1], onOpenMarkdownLink));
      return;
    }
    flushList();
    if (heading) {
      const Tag = heading[1].length === 1 ? "h3" : heading[1].length === 2 ? "h4" : "h5";
      blocks.push(
        React.createElement(
          Tag,
          { key: index },
          renderInlineMarkdown(heading[2], onOpenMarkdownLink),
        ),
      );
    } else if (line.trim() === "") {
      blocks.push(<br key={index} />);
    } else {
      blocks.push(<p key={index}>{renderInlineMarkdown(line, onOpenMarkdownLink)}</p>);
    }
  });
  flushList();
  flushCodeBlock();
  return <>{blocks}</>;
}

function piPromptMeta(text: string): string {
  const lines = text.length === 0 ? 0 : text.split("\n").length;
  return `${lines} ${lines === 1 ? "line" : "lines"} · ${text.length} chars`;
}

function truncatePromptPreview(text: string, maxChars = 180): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  if (normalized.length <= maxChars) return normalized;
  return `${normalized.slice(0, maxChars).trimEnd()}…`;
}

export function PiTextBody({
  text,
  renderMarkdown,
  onOpenMarkdownLink,
}: {
  text: string;
  renderMarkdown: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
}) {
  if (renderMarkdown) {
    return (
      <div className="pi-entry-body pi-entry-markdown">
        <SimplePiMarkdown text={text} onOpenMarkdownLink={onOpenMarkdownLink} />
      </div>
    );
  }

  return (
    <div className="pi-entry-body">
      <pre className="pi-entry-pre">{text}</pre>
    </div>
  );
}

// ── Entry props ──

export interface EntryProps {
  entry: PiRpcActivityEntry;
  isStreaming: boolean;
  collapsed?: boolean;
  isPendingTool?: boolean;
  isRunning?: boolean;
  renderMarkdown?: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  onHydrateCompactEntry?: (compactId: string) => void;
}

// ── Activity entry (memoized) ──

export const ActivityEntry = React.memo(function ActivityEntry({
  entry,
  isStreaming,
  collapsed,
  isPendingTool,
  isRunning,
  renderMarkdown = true,
  onOpenMarkdownLink,
  onHydrateCompactEntry,
}: EntryProps) {
  switch (entry.type) {
    case "text":
      if (isStreaming) {
        return (
          <details open={!collapsed} className="pi-entry-collapsible pi-entry-assistant">
            <summary className="pi-entry-summary">💬 Assistant</summary>
            <div className="pi-entry-body">
              <pre className="pi-entry-pre">{entry.delta}</pre>
            </div>
          </details>
        );
      }
      if (collapsed) {
        return (
          <LazyActivityDetails
            className="pi-entry-collapsible pi-entry-assistant"
            summaryClassName="pi-entry-summary"
            summary="💬 Assistant"
          >
            <PiTextBody
              text={entry.delta}
              renderMarkdown={renderMarkdown}
              onOpenMarkdownLink={onOpenMarkdownLink}
            />
          </LazyActivityDetails>
        );
      }
      return (
        <details open className="pi-entry-collapsible pi-entry-assistant">
          <summary className="pi-entry-summary">💬 Assistant</summary>
          <PiTextBody
            text={entry.delta}
            renderMarkdown={renderMarkdown}
            onOpenMarkdownLink={onOpenMarkdownLink}
          />
        </details>
      );

    case "thinking":
      if (isStreaming) {
        return (
          <details open={!collapsed} className="pi-entry-collapsible pi-entry-thinking">
            <summary className="pi-entry-summary">💭 Thinking</summary>
            <div className="pi-entry-body">
              <pre className="pi-entry-pre">{entry.delta}</pre>
            </div>
          </details>
        );
      }
      if (collapsed) {
        return (
          <LazyActivityDetails
            className="pi-entry-collapsible pi-entry-thinking"
            summaryClassName="pi-entry-summary"
            summary="💭 Thinking"
          >
            <PiTextBody
              text={entry.delta}
              renderMarkdown={renderMarkdown}
              onOpenMarkdownLink={onOpenMarkdownLink}
            />
          </LazyActivityDetails>
        );
      }
      return (
        <details open className="pi-entry-collapsible pi-entry-thinking">
          <summary className="pi-entry-summary">💭 Thinking</summary>
          <PiTextBody
            text={entry.delta}
            renderMarkdown={renderMarkdown}
            onOpenMarkdownLink={onOpenMarkdownLink}
          />
        </details>
      );

    case "tool-use": {
      // Tools that show editable diffs stay open; all others collapsed
      const toolDisplay = getToolDisplayInfo(entry.name, entry.input);
      const isEditTool = entry.name === "edit" || entry.name === "write";
      // Until the result arrives, keep file tools visibly active and show the best
      // available preview from the tool input. The final result replaces this with
      // full-file before/after payloads when available.
      if (isEditTool) {
        const raw = entry.input as Record<string, unknown> | undefined;
        const editsList = Array.isArray(raw?.edits)
          ? (raw!.edits as Record<string, unknown>[])
          : raw?.edit
            ? [raw.edit as Record<string, unknown>]
            : raw?.oldText || raw?.old_text
              ? [raw]
              : null;
        const filePath = (raw?.file_path as string) ?? (raw?.path as string) ?? "";
        const editCount = editsList ? editsList.length : 0;
        const content = (raw?.content as string | undefined) ?? "";
        return (
          <LazyActivityDetails
            className="pi-entry-collapsible pi-tool-entry"
            summaryClassName="pi-entry-summary pi-tool-summary"
            summary={
              <>
                <span className="pi-tool-icon">{toolDisplay.icon}</span>
                <strong>{toolDisplay.label}</strong>
                {filePath && <span className="pi-tool-detail pi-tool-detail-path">{filePath}</span>}
                {editCount > 0 && (
                  <span className="pi-tool-meta">
                    {editCount} {editCount === 1 ? "edit" : "edits"}
                  </span>
                )}
                {isPendingTool && isRunning ? (
                  <>
                    <span className="pi-tool-meta">
                      {entry.name === "write" ? "writing" : "editing"}…
                    </span>
                    <LiveTimer />
                  </>
                ) : null}
              </>
            }
          >
            <div className="pi-entry-body pi-tool-body">
              {entry.name === "write" ? (
                <PiCodePreview content={content} filePath={filePath} />
              ) : (
                <PiStaticDiffViewer input={entry.input} filePath={filePath} />
              )}
            </div>
          </LazyActivityDetails>
        );
      }
      return (
        <details
          className={`pi-entry-collapsible pi-tool-entry ${toolDisplay.className}`}
          open={isPendingTool}
        >
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">{toolDisplay.icon}</span>
            <strong>{toolDisplay.label}</strong>
            {toolDisplay.detail && (
              <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
                {toolDisplay.detail}
              </span>
            )}
            {isPendingTool && isRunning && <LiveTimer />}
          </summary>
          <div className="pi-entry-body pi-tool-body">
            {entry.name === "bash" && toolDisplay.detail ? (
              <pre className="pi-bash-command">$ {toolDisplay.detail}</pre>
            ) : (
              <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>
            )}
          </div>
        </details>
      );
    }

    case "tool-result": {
      // Use lightweight previews for file-backed tool results in the activity stream.
      const isWriteResult = entry.toolName === "write" && entry.filePath;
      const isReadResult = entry.toolName === "read" && entry.filePath;
      const isEmptyPreviousWrite = isWriteResult && entry.diffPayload?.before === "";
      const isFileDiffResult = Boolean(
        entry.diffPayload && entry.filePath && !isEmptyPreviousWrite,
      );
      const hasFilePath = Boolean(entry.filePath);
      const resultMeta = entry.resultMeta ?? formatToolResultMeta(entry.content);
      return (
        <LazyActivityDetails
          className="pi-entry-collapsible"
          summaryClassName="pi-entry-summary pi-tool-summary"
          defaultOpen={!isFileDiffResult && !collapsed}
          lazy={isFileDiffResult}
          summary={
            <>
              <span className="pi-tool-icon">
                {isWriteResult ? "✍️" : isReadResult ? "📖" : "🔧"}
              </span>
              <strong>
                {isWriteResult ? "Write result" : isReadResult ? "Read result" : "Tool result"}
              </strong>
              {hasFilePath && (
                <span className="pi-tool-detail pi-tool-detail-path">{entry.filePath}</span>
              )}
              <span className="pi-tool-meta">{entry.isError ? "error" : resultMeta}</span>
            </>
          }
        >
          <div className="pi-entry-body">
            {isReadResult ? (
              <PiReadFileReference filePath={entry.filePath!} meta={resultMeta} />
            ) : isFileDiffResult ? (
              <PiStaticDiffViewer
                input={{}}
                filePath={entry.filePath!}
                diffPayload={entry.diffPayload}
              />
            ) : isWriteResult ? (
              <PiCodePreview
                content={
                  isEmptyPreviousWrite && entry.diffPayload
                    ? entry.diffPayload.after
                    : entry.content
                }
                filePath={entry.filePath!}
              />
            ) : (
              <pre className="pi-entry-pre">{entry.content}</pre>
            )}
          </div>
        </LazyActivityDetails>
      );
    }

    case "question":
      return (
        <details open={!collapsed} className="pi-entry-collapsible">
          <summary className="pi-entry-summary">🤖 Question</summary>
          <div className="pi-entry-body">{entry.label}</div>
        </details>
      );

    case "user-input":
      return (
        <div className="pi-entry pi-entry-user">
          <span className="pi-entry-icon">👤</span>
          <span className="pi-entry-body">{entry.text}</span>
        </div>
      );

    case "initial-prompt":
      return (
        <details className="pi-entry-collapsible pi-entry-initial-prompt">
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">🚀</span>
            <strong>Initial prompt</strong>
            <span className="pi-tool-detail pi-tool-detail-text">
              {truncatePromptPreview(entry.text)}
            </span>
            <span className="pi-tool-meta">{piPromptMeta(entry.text)}</span>
          </summary>
          <div className="pi-entry-body pi-initial-prompt-body">
            <div className="pi-initial-prompt-actions">
              <span>
                Exact {entry.source === "kanban-dispatcher" ? "Kanban dispatcher" : "session"}{" "}
                prompt sent to Pi RPC{entry.runId ? ` · ${entry.runId}` : ""}.
              </span>
              <button
                className="secondary-button compact-button"
                onClick={() => void navigator.clipboard?.writeText(entry.text)}
              >
                Copy prompt
              </button>
            </div>
            <pre className="pi-entry-pre">{entry.text}</pre>
          </div>
        </details>
      );

    case "tool-call-streaming":
      return (
        <StreamingToolCallCard
          name={entry.name}
          partialArgs={entry.partialArgs}
          isRunning={isRunning}
          liveTimer={<LiveTimer />}
        />
      );

    case "status":
      return (
        <div className="pi-entry pi-entry-status">
          <span className="pi-entry-body muted">{entry.status}</span>
        </div>
      );

    case "compact":
      return (
        <details open={!collapsed} className="pi-entry-collapsible pi-entry-compact">
          <summary className="pi-entry-summary pi-tool-summary">
            <span className="pi-tool-icon">◦</span>
            <strong>{entry.title}</strong>
            {entry.detail ? (
              <span className="pi-tool-detail pi-tool-detail-text">{entry.detail}</span>
            ) : null}
            {entry.meta ? <span className="pi-tool-meta">{entry.meta}</span> : null}
          </summary>
          <div className="pi-entry-body pi-compact-hydration-body">
            {entry.hydratedEntry ? (
              <div className="pi-compact-hydrated-entry">
                <div className="pi-tool-result-label">Original entry</div>
                <ActivityEntry
                  entry={entry.hydratedEntry}
                  isStreaming={false}
                  collapsed={false}
                  isPendingTool={false}
                  isRunning={isRunning}
                  renderMarkdown={renderMarkdown}
                  onOpenMarkdownLink={onOpenMarkdownLink}
                  onHydrateCompactEntry={onHydrateCompactEntry}
                />
              </div>
            ) : entry.hydrateRef ? (
              <div className="pi-compact-hydration-actions">
                <button
                  type="button"
                  className="secondary-button compact-button"
                  disabled={entry.hydrateStatus === "loading"}
                  onClick={(event) => {
                    event.preventDefault();
                    onHydrateCompactEntry?.(entry.id);
                  }}
                >
                  {entry.hydrateStatus === "loading" ? "Loading original…" : "Expand original"}
                </button>
                {entry.hydrateStatus === "error" && entry.hydrateError ? (
                  <span className="pi-compact-hydration-error">{entry.hydrateError}</span>
                ) : null}
              </div>
            ) : (
              <span className="pi-entry-body muted">Original content unavailable.</span>
            )}
          </div>
        </details>
      );

    default:
      return null;
  }
});

// ── Live elapsed timer for pending tool calls ──
// Shows a live counter starting 2s after mount, ticking every second.

function LiveTimer() {
  const [elapsed, setElapsed] = React.useState(0);
  const [visible, setVisible] = React.useState(false);

  React.useEffect(() => {
    const showTimer = setTimeout(() => setVisible(true), 2000);
    const tick = setInterval(() => {
      setElapsed((s) => s + 1);
    }, 1000);
    return () => {
      clearTimeout(showTimer);
      clearInterval(tick);
    };
  }, []);

  if (!visible) return null;
  return <span className="dimmed"> ⏱ {elapsed}s</span>;
}
