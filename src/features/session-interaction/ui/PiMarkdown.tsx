import React from "react";
import { ChangeSizeView } from "../../../shared/ui/ChangeSizeView";
import type { HandoffChangeSize } from "../domain/handoffChangeSizes";
import { HandoffChangeSizesContext } from "../hooks/useHandoffChangeSizes";
import {
  hasUnsafePiMarkdownProtocol,
  parsePiMarkdownTable,
  parsePiTaskHandoff,
  splitRawPiMarkdownUrlMatch,
  type PiMarkdownFileReferenceResolver,
} from "../domain/piMarkdown";
import { ReplyCopyButton } from "./ReplyCopyButton";

export type PiMarkdownLinkHandler = (href: string | undefined) => void;

const DoneHandoffContext = React.createContext(false);
const FRICTION_NOTICE_LABEL = /^Friction recorded: \d+ entr(?:y|ies)$/;

function PiMarkdownLink({
  href,
  children,
  onOpenMarkdownLink,
}: {
  href: string;
  children: React.ReactNode;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
}) {
  const inDoneHandoff = React.useContext(DoneHandoffContext);
  const trimmedHref = href.trim();
  if (!trimmedHref || trimmedHref.startsWith("#") || hasUnsafePiMarkdownProtocol(trimmedHref)) {
    return <span className="pi-safelink">{children}</span>;
  }
  const isFrictionNotice =
    inDoneHandoff &&
    typeof children === "string" &&
    FRICTION_NOTICE_LABEL.test(children) &&
    /friction\.md$/.test(trimmedHref);

  return (
    <button
      type="button"
      className={
        isFrictionNotice
          ? "markdown-link-button pi-markdown-link-button pi-markdown-link-button--friction"
          : "markdown-link-button pi-markdown-link-button"
      }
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
        <PiMarkdownLink key={key} href={match[5]} onOpenMarkdownLink={onOpenMarkdownLink}>
          {match[4]}
        </PiMarkdownLink>,
      );
    } else if (match[6]) {
      const { href, trailingPunctuation } = splitRawPiMarkdownUrlMatch(match[6]);
      nodes.push(
        <PiMarkdownLink key={key} href={href} onOpenMarkdownLink={onOpenMarkdownLink}>
          {href}
        </PiMarkdownLink>,
      );
      if (trailingPunctuation) nodes.push(trailingPunctuation);
    } else if (match[7]) {
      const href = resolveFileReference?.(match[7]);
      if (href) {
        nodes.push(
          <PiMarkdownLink key={key} href={href} onOpenMarkdownLink={onOpenMarkdownLink}>
            {match[7]}
          </PiMarkdownLink>,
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

export function PiInlineText({
  text,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  text: string;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
}) {
  return <>{renderInlineMarkdown(text, onOpenMarkdownLink, resolveFileReference)}</>;
}

function TaskHandoff({
  children,
  defaultOpen,
}: {
  children: React.ReactNode;
  defaultOpen: boolean;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <details
      className="pi-entry-collapsible pi-task-handoff"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary className="pi-entry-summary">
        <span aria-hidden="true">{open ? "▾" : "▸"} </span>Task handoff
      </summary>
      {open ? <div className="pi-entry-body">{children}</div> : null}
    </details>
  );
}

function HandoffChangeSizes({
  embedded,
  done,
}: {
  embedded: readonly HandoffChangeSize[] | null;
  done: boolean;
}) {
  const recorded = React.useContext(HandoffChangeSizesContext);
  const records = embedded ?? (done ? recorded : []);
  if (records.length === 0) return null;
  return (
    <section className="pi-handoff-change-size">
      <h4>Change size</h4>
      {records.map(({ number, size }, index) => (
        <React.Fragment key={index}>
          <h5>PR #{number}</h5>
          <ChangeSizeView size={size} caption={`Change size for PR #${number}`} />
        </React.Fragment>
      ))}
    </section>
  );
}

function SimplePiMarkdown({
  text,
  onOpenMarkdownLink,
  resolveFileReference,
  taskHandoff = false,
  copyCode = false,
  nestedLists = false,
}: {
  text: string;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
  taskHandoff?: boolean;
  copyCode?: boolean;
  nestedLists?: boolean;
}) {
  const lines = text.split("\n");
  const blocks: React.ReactNode[] = [];
  let listItems: Array<{ content: React.ReactNode; children: React.ReactNode[] }> = [];
  let codeBlock: string[] | null = null;
  let codeFence = "";
  let codeFenceIndent = 0;

  function flushList() {
    if (listItems.length === 0) return;
    const key = `list:${blocks.length}`;
    blocks.push(
      <ul key={key}>
        {listItems.map(({ content, children }, index) => (
          <li key={index}>
            {content}
            {children.length > 0 && (
              <ul>
                {children.map((child, childIndex) => (
                  <li key={childIndex}>{child}</li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>,
    );
    listItems = [];
  }

  function flushCodeBlock() {
    if (!codeBlock) return;
    const key = `code:${blocks.length}`;
    const body = codeBlock.join("\n");
    const pre = (
      <pre key={key} className="pi-entry-pre pi-entry-markdown-code">
        {body}
      </pre>
    );
    blocks.push(
      copyCode && body.trim() ? (
        <div key={key} className="pi-entry-copyable-code">
          {pre}
          <ReplyCopyButton
            label="Copy code"
            text={
              codeFenceIndent === 0
                ? body
                : body.replace(/^[ \t]+/gm, (indent) => indent.slice(codeFenceIndent))
            }
          />
        </div>
      ) : (
        pre
      ),
    );
    codeBlock = null;
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (codeBlock) {
      if (
        fence?.[0] === codeFence[0] &&
        fence.length >= codeFence.length &&
        line.trim() === fence
      ) {
        flushCodeBlock();
      } else {
        codeBlock.push(line);
      }
      continue;
    }
    if (fence) {
      flushList();
      codeFence = fence;
      codeFenceIndent = line.length - line.trimStart().length;
      codeBlock = [];
      continue;
    }

    const quote = /^ {0,3}> ?(.*)$/.exec(line);
    if (quote) {
      flushList();
      const quotedLines = [quote[1]];
      while (index + 1 < lines.length) {
        const next = /^ {0,3}> ?(.*)$/.exec(lines[index + 1]);
        if (!next) break;
        quotedLines.push(next[1]);
        index += 1;
      }
      blocks.push(
        <blockquote key={`quote:${index}`}>
          <SimplePiMarkdown
            text={quotedLines.join("\n")}
            copyCode={copyCode}
            onOpenMarkdownLink={onOpenMarkdownLink}
            resolveFileReference={resolveFileReference}
          />
        </blockquote>,
      );
      continue;
    }

    const handoff = taskHandoff ? parsePiTaskHandoff(lines, index) : null;
    if (handoff) {
      flushList();
      const changeSize = (
        <HandoffChangeSizes
          key={`change-size:${index}`}
          embedded={handoff.embeddedChangeSizes}
          done={handoff.done}
        />
      );
      if (handoff.text.trim() || handoff.needsYou.trim()) {
        const markdown = (body: string) =>
          body.trim() && (
            <SimplePiMarkdown
              text={body}
              copyCode={copyCode}
              onOpenMarkdownLink={onOpenMarkdownLink}
              resolveFileReference={resolveFileReference}
            />
          );
        blocks.push(
          <TaskHandoff key={`handoff:${index}`} defaultOpen={handoff.defaultOpen}>
            <DoneHandoffContext.Provider value={handoff.done}>
              {markdown(handoff.text)}
              {changeSize}
              {markdown(handoff.needsYou)}
            </DoneHandoffContext.Provider>
          </TaskHandoff>,
        );
      } else {
        blocks.push(changeSize);
      }
      index = handoff.nextLine - 1;
      continue;
    }

    const heading = /^(#{1,3})\s+(.+)$/.exec(line);
    const bullet = /^(\s*)[-*+]\s+(.+)$/.exec(line);
    if (bullet) {
      const content = renderInlineMarkdown(bullet[2], onOpenMarkdownLink, resolveFileReference);
      const parent = listItems.at(-1);
      if (nestedLists && bullet[1].length >= 2 && parent) parent.children.push(content);
      else listItems.push({ content, children: [] });
      continue;
    }
    flushList();
    const table = parsePiMarkdownTable(lines, index);
    if (table) {
      blocks.push(
        <div
          key={index}
          className="pi-markdown-table-scroll"
          tabIndex={0}
          aria-label="Scrollable Markdown table"
        >
          <table>
            <thead>
              <tr>
                {table.headers.map((cell, column) => (
                  <th key={column} scope="col" style={{ textAlign: table.alignments[column] }}>
                    {renderInlineMarkdown(cell, onOpenMarkdownLink, resolveFileReference)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {row.map((cell, column) => (
                    <td key={column} style={{ textAlign: table.alignments[column] }}>
                      {renderInlineMarkdown(cell, onOpenMarkdownLink, resolveFileReference)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      index = table.nextLine - 1;
    } else if (heading) {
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
  }
  flushList();
  flushCodeBlock();
  return <>{blocks}</>;
}

export function PiTextBody({
  text,
  renderMarkdown,
  onOpenMarkdownLink,
  resolveFileReference,
  taskHandoff = false,
  copyCode = false,
  nestedLists = false,
}: {
  text: string;
  renderMarkdown: boolean;
  onOpenMarkdownLink?: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
  taskHandoff?: boolean;
  copyCode?: boolean;
  nestedLists?: boolean;
}) {
  if (renderMarkdown) {
    return (
      <div className="pi-entry-body pi-entry-markdown">
        <SimplePiMarkdown
          text={text}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
          taskHandoff={taskHandoff}
          copyCode={copyCode}
          nestedLists={nestedLists}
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
