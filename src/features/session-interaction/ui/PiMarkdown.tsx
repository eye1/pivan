import React from "react";
import {
  hasUnsafePiMarkdownProtocol,
  splitRawPiMarkdownUrlMatch,
  type PiMarkdownFileReferenceResolver,
} from "../domain/piMarkdown";

export type PiMarkdownLinkHandler = (href: string | undefined) => void;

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
  if (!trimmedHref || trimmedHref.startsWith("#") || hasUnsafePiMarkdownProtocol(trimmedHref)) {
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

const FILE_REFERENCE_PATTERN =
  "(?:[A-Za-z0-9][A-Za-z0-9_.-]*\\/)*[A-Za-z0-9][A-Za-z0-9_.-]*\\.(?:mdx|md|tsx|ts|jsx|js|json|scss|css|html|rs|py|sh|yaml|yml)";

function renderInlineMarkdown(
  text: string,
  onOpenMarkdownLink?: PiMarkdownLinkHandler,
  resolveFileReference?: PiMarkdownFileReferenceResolver,
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const pattern = new RegExp(
    `(\\*\\*([^*]+)\\*\\*|\`([^\`]+)\`|\\[([^\\]]+)\\]\\(([^)]+)\\)|(https?:\\/\\/[^\\s<>()]+)|(${FILE_REFERENCE_PATTERN}))`,
    "g",
  );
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
      const { href, trailingPunctuation } = splitRawPiMarkdownUrlMatch(match[6]);
      nodes.push(
        <SafeLink key={key} href={href} onOpenMarkdownLink={onOpenMarkdownLink}>
          {href}
        </SafeLink>,
      );
      if (trailingPunctuation) nodes.push(trailingPunctuation);
    } else if (match[7]) {
      const href = resolveFileReference?.(match[7]);
      if (href) {
        nodes.push(
          <SafeLink key={key} href={href} onOpenMarkdownLink={onOpenMarkdownLink}>
            {match[7]}
          </SafeLink>,
        );
      } else {
        nodes.push(match[7]);
      }
    }
    lastIndex = pattern.lastIndex;
  }
  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return nodes;
}

function SimplePiMarkdown({
  text,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  text: string;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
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
      listItems.push(renderInlineMarkdown(bullet[1], onOpenMarkdownLink, resolveFileReference));
      return;
    }
    flushList();
    if (heading) {
      const Tag = heading[1].length === 1 ? "h3" : heading[1].length === 2 ? "h4" : "h5";
      blocks.push(
        React.createElement(
          Tag,
          { key: index },
          renderInlineMarkdown(heading[2], onOpenMarkdownLink, resolveFileReference),
        ),
      );
    } else if (line.trim() === "") {
      blocks.push(<br key={index} />);
    } else {
      blocks.push(
        <p key={index}>{renderInlineMarkdown(line, onOpenMarkdownLink, resolveFileReference)}</p>,
      );
    }
  });
  flushList();
  flushCodeBlock();
  return <>{blocks}</>;
}

export function PiTextBody({
  text,
  renderMarkdown,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  text: string;
  renderMarkdown: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
}) {
  if (renderMarkdown) {
    return (
      <div className="pi-entry-body pi-entry-markdown">
        <SimplePiMarkdown
          text={text}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
        />
      </div>
    );
  }

  return (
    <div className="pi-entry-body">
      <pre className="pi-entry-pre">{text}</pre>
    </div>
  );
}
