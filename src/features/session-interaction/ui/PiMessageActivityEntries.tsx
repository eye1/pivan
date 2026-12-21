import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { MessageTraceControl } from "./MessageTraceControl";
import { piImageAttachmentActivityLabel } from "../domain/piImageActivity";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { PiTextBody } from "./PiMarkdown";
import { ReplyCopyButton } from "./ReplyCopyButton";
import type { EntryProps } from "./PiActivityEntry";

export function AssistantMessageEntry({
  entry,
  isStreaming,
  collapsed,
  onInspectMessage,
  onOpenMarkdownLink,
  resolveFileReference,
  sessionOutputPreview,
  copyAssistantReply,
  renderMarkdown,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "text" }>;
  renderMarkdown: boolean;
} & Pick<
  EntryProps,
  | "isStreaming"
  | "collapsed"
  | "onInspectMessage"
  | "onOpenMarkdownLink"
  | "resolveFileReference"
  | "sessionOutputPreview"
  | "copyAssistantReply"
>) {
  const canCopy =
    !isStreaming &&
    copyAssistantReply &&
    entry.assistantMessage?.finalized !== false &&
    Boolean(entry.delta.trim());
  const trace = <MessageTraceControl entry={entry} onInspect={onInspectMessage} />;
  const assistantSummary = (
    <>
      💬 Assistant
      {canCopy ? (
        <span className="pi-assistant-summary-actions">
          <ReplyCopyButton label="Copy message" text={entry.delta} />
          {trace}
        </span>
      ) : (
        trace
      )}
    </>
  );
  if (isStreaming) {
    return (
      <details open={!collapsed} className="pi-entry-collapsible pi-entry-assistant">
        <summary className="pi-entry-summary">{assistantSummary}</summary>
        <div className="pi-entry-body">
          <pre className="pi-entry-pre">{entry.delta}</pre>
        </div>
      </details>
    );
  }
  const body = (
    <PiTextBody
      text={entry.delta}
      renderMarkdown={renderMarkdown}
      onOpenMarkdownLink={onOpenMarkdownLink}
      resolveFileReference={resolveFileReference}
      taskHandoff={sessionOutputPreview}
      copyCode={canCopy}
    />
  );
  if (collapsed) {
    return (
      <LazyActivityDetails
        className="pi-entry-collapsible pi-entry-assistant"
        summaryClassName="pi-entry-summary"
        summary={assistantSummary}
      >
        {body}
      </LazyActivityDetails>
    );
  }
  return (
    <details open className="pi-entry-collapsible pi-entry-assistant">
      <summary className="pi-entry-summary">{assistantSummary}</summary>
      {body}
    </details>
  );
}

export function ThinkingEntry({
  entry,
  isStreaming,
  collapsed,
  onInspectMessage,
  onOpenMarkdownLink,
  resolveFileReference,
  renderMarkdown,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "thinking" }>;
  renderMarkdown: boolean;
} & Pick<
  EntryProps,
  "isStreaming" | "collapsed" | "onInspectMessage" | "onOpenMarkdownLink" | "resolveFileReference"
>) {
  const thinkingSummary = (
    <>
      💭 Thinking
      <MessageTraceControl entry={entry} onInspect={onInspectMessage} />
    </>
  );
  if (isStreaming) {
    return (
      <details open={!collapsed} className="pi-entry-collapsible pi-entry-thinking">
        <summary className="pi-entry-summary">{thinkingSummary}</summary>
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
        summary={thinkingSummary}
      >
        <PiTextBody
          text={entry.delta}
          renderMarkdown={renderMarkdown}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
        />
      </LazyActivityDetails>
    );
  }
  return (
    <details open className="pi-entry-collapsible pi-entry-thinking">
      <summary className="pi-entry-summary">{thinkingSummary}</summary>
      <PiTextBody
        text={entry.delta}
        renderMarkdown={renderMarkdown}
        onOpenMarkdownLink={onOpenMarkdownLink}
        resolveFileReference={resolveFileReference}
      />
    </details>
  );
}

function piPromptMeta(text: string): string {
  const lines = text.length === 0 ? 0 : text.split("\n").length;
  return `${lines} ${lines === 1 ? "line" : "lines"} · ${text.length} chars`;
}

export function QuestionEntry({
  entry,
  collapsed,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "question" }>;
} & Pick<EntryProps, "collapsed">) {
  return (
    <details open={!collapsed} className="pi-entry-collapsible">
      <summary className="pi-entry-summary">🤖 Question</summary>
      <div className="pi-entry-body">{entry.label}</div>
    </details>
  );
}

export function UserInputEntry({
  entry,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "user-input" }>;
}) {
  return (
    <div className="pi-entry pi-entry-user">
      <span className="pi-entry-icon">👤</span>
      <span className="pi-entry-body">
        {entry.text}
        {typeof entry.imageCount === "number" &&
          Number.isSafeInteger(entry.imageCount) &&
          entry.imageCount > 0 && (
            <span className="pi-entry-image-count">
              {piImageAttachmentActivityLabel(entry.imageCount)}
            </span>
          )}
      </span>
    </div>
  );
}

export function InitialPromptEntry({
  entry,
  collapsed,
  onOpenMarkdownLink,
  resolveFileReference,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "initial-prompt" }>;
} & Pick<EntryProps, "collapsed" | "onOpenMarkdownLink" | "resolveFileReference">) {
  return (
    <LazyActivityDetails
      className="pi-entry-collapsible pi-entry-initial-prompt"
      summaryClassName="pi-entry-summary pi-tool-summary"
      defaultOpen={!collapsed}
      summary={
        <>
          <span className="pi-tool-icon">🚀</span>
          <strong>Initial prompt</strong>
          <span className="pi-tool-meta">{piPromptMeta(entry.text)}</span>
        </>
      }
    >
      <div className="pi-entry-body pi-initial-prompt-body">
        <div className="pi-initial-prompt-actions">
          <span>
            Exact {entry.source === "kanban-dispatcher" ? "Kanban dispatcher" : "session"} prompt
            sent to Pi RPC{entry.runId ? ` · ${entry.runId}` : ""}.
          </span>
        </div>
        <PiTextBody
          text={entry.text}
          renderMarkdown={true}
          onOpenMarkdownLink={onOpenMarkdownLink}
          resolveFileReference={resolveFileReference}
        />
      </div>
    </LazyActivityDetails>
  );
}

export function StatusEntry({ entry }: { entry: Extract<PiRpcActivityEntry, { type: "status" }> }) {
  if (entry.status.startsWith("[Pivan session delivery]\n")) {
    const inputs = entry.status
      .split("\n")
      .filter((line) =>
        /^(Session event from|Message from session|Operator decision via coordinator) /.test(line),
      );
    const summary =
      inputs.length === 1
        ? inputs[0].replace(/, session [^)]+\):$/, ")").replace(/:$/, "")
        : `${inputs.length || "New"} session inputs`;
    return (
      <details className="pi-entry-collapsible pi-entry-session-notice">
        <summary className="pi-entry-summary">{summary}</summary>
        <div className="pi-entry-body">
          {entry.status.replace(/^\[Pivan session delivery\]\n/, "")}
        </div>
      </details>
    );
  }
  return (
    <div className="pi-entry pi-entry-status">
      <span className="pi-entry-body muted">{entry.status}</span>
    </div>
  );
}
