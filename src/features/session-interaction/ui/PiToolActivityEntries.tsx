import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import { formatToolResultMeta, getToolDisplayInfo, isReadEquivalentTool } from "../../../shared/pi";
import { ToolRouteIndicator } from "../../../components/ToolRouteIndicator";
import { isSuccessfulReadFile } from "../domain/readFilePresentation";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { PiReadFileReference, PiReadFileRow } from "./PiReadFileReference";
import { PiCodePreview, PiStaticDiffViewer } from "./PiStaticDiffViewer";
import { PiToolOutput } from "./PiToolOutput";
import { StreamingToolCallCard } from "./StreamingToolCallCard";
import { ToolLogText } from "./ToolLogText";
import type { EntryProps } from "./PiActivityEntry";

function toolInspectionHandler(toolId: string, onInspectTool?: (toolId: string) => void) {
  return onInspectTool && toolId ? () => onInspectTool(toolId) : undefined;
}

export function ToolUseEntry({
  entry,
  collapsed,
  isPendingTool,
  isRunning,
  onInspectTool,
  defaultExpandedToolContent,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "tool-use" }>;
  defaultExpandedToolContent: boolean;
} & Pick<EntryProps, "collapsed" | "isPendingTool" | "isRunning" | "onInspectTool">) {
  const onInspect = toolInspectionHandler(entry.id, onInspectTool);
  const toolDisplay = getToolDisplayInfo(entry.name, entry.input);
  const isEditTool = entry.name === "edit" || entry.name === "write";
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
        summaryClassName={`pi-entry-summary pi-tool-summary${isPendingTool && isRunning ? " pi-tool-summary-has-route" : ""}`}
        defaultOpen={defaultExpandedToolContent && !collapsed}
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
                <ToolRouteIndicator status="running" onInspect={onInspect} />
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
      open={isPendingTool || (defaultExpandedToolContent && !collapsed)}
    >
      <summary
        className={`pi-entry-summary pi-tool-summary${isPendingTool && isRunning ? " pi-tool-summary-has-route" : ""}`}
      >
        <span className="pi-tool-icon">{toolDisplay.icon}</span>
        <strong>{toolDisplay.label}</strong>
        {toolDisplay.detail && (
          <span className={`pi-tool-detail pi-tool-detail-${toolDisplay.detailKind}`}>
            {toolDisplay.detail}
          </span>
        )}
        {isPendingTool && isRunning ? (
          <ToolRouteIndicator status="running" onInspect={onInspect} />
        ) : null}
      </summary>
      <div className="pi-entry-body pi-tool-body">
        {entry.name === "bash" && toolDisplay.detail ? (
          <pre className="pi-bash-command">
            $ <ToolLogText text={toolDisplay.detail} mode="input" origin={entry.origin} />
          </pre>
        ) : (
          <pre className="pi-entry-pre">{JSON.stringify(entry.input, null, 2)}</pre>
        )}
      </div>
    </details>
  );
}

export function ToolResultEntry({
  entry,
  collapsed,
  onInspectTool,
  defaultExpandedToolContent,
  sessionOutputPreview,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "tool-result" }>;
  defaultExpandedToolContent: boolean;
  sessionOutputPreview: boolean;
} & Pick<EntryProps, "collapsed" | "onInspectTool">) {
  const onInspect = toolInspectionHandler(entry.toolUseId, onInspectTool);
  const isWriteResult = entry.toolName === "write" && entry.filePath;
  const isReadResult =
    isReadEquivalentTool(entry.toolName) &&
    typeof entry.filePath === "string" &&
    entry.filePath.length > 0;
  const isEmptyPreviousWrite = isWriteResult && entry.diffPayload?.before === "";
  const isFileDiffResult = Boolean(entry.diffPayload && entry.filePath && !isEmptyPreviousWrite);
  const hasFilePath = Boolean(entry.filePath);
  const resultMeta = entry.resultMeta ?? formatToolResultMeta(entry.content);
  if (isSuccessfulReadFile(entry.toolName, entry.isError, entry.filePath)) {
    return (
      <PiReadFileRow
        label="Read result"
        filePath={entry.filePath}
        meta={resultMeta}
        onInspect={onInspect}
      />
    );
  }
  return (
    <LazyActivityDetails
      className="pi-entry-collapsible"
      summaryClassName="pi-entry-summary pi-tool-summary pi-tool-summary-has-route"
      defaultOpen={
        defaultExpandedToolContent && !collapsed ? true : !isFileDiffResult && !collapsed
      }
      lazy={isFileDiffResult && !(defaultExpandedToolContent && !collapsed)}
      summary={
        <>
          <span className="pi-tool-icon">{isWriteResult ? "✍️" : isReadResult ? "📖" : "🔧"}</span>
          <strong>
            {isWriteResult ? "Write result" : isReadResult ? "Read result" : "Tool result"}
          </strong>
          {hasFilePath && (
            <span className="pi-tool-detail pi-tool-detail-path">{entry.filePath}</span>
          )}
          <span className="pi-tool-meta">{entry.isError ? "error" : resultMeta}</span>
          <ToolRouteIndicator status={entry.isError ? "error" : "done"} onInspect={onInspect} />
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
              isEmptyPreviousWrite && entry.diffPayload ? entry.diffPayload.after : entry.content
            }
            filePath={entry.filePath!}
          />
        ) : (
          <PiToolOutput
            key={entry.toolUseId}
            content={entry.content}
            origin={entry.origin}
            toolName={entry.toolName}
            sessionPreview={sessionOutputPreview}
          />
        )}
      </div>
    </LazyActivityDetails>
  );
}

export function StreamingToolCallEntry({
  entry,
  isRunning,
  onInspectTool,
  autoFollowToolContent,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "tool-call-streaming" }>;
  autoFollowToolContent: boolean;
} & Pick<EntryProps, "isRunning" | "onInspectTool">) {
  const onInspect = toolInspectionHandler(entry.id, onInspectTool);
  return (
    <StreamingToolCallCard
      key={entry.id}
      name={entry.name}
      partialArgs={entry.partialArgs}
      origin={entry.origin}
      onInspect={onInspect}
      autoFollow={autoFollowToolContent}
      isRunning={isRunning}
    />
  );
}

export function StreamingToolOutputEntry({
  entry,
  collapsed,
  onInspectTool,
  sessionOutputPreview,
}: {
  entry: Extract<PiRpcActivityEntry, { type: "tool-output-streaming" }>;
  sessionOutputPreview: boolean;
} & Pick<EntryProps, "collapsed" | "onInspectTool">) {
  const onInspect = toolInspectionHandler(entry.toolUseId, onInspectTool);
  const content = sessionOutputPreview ? (entry.sessionContent ?? entry.content) : entry.content;
  const hideEmptyBody = sessionOutputPreview && entry.sessionContent === "";
  return (
    <details open={!collapsed} className="pi-entry-collapsible pi-tool-entry">
      <summary className="pi-entry-summary pi-tool-summary pi-tool-summary-has-route">
        <span className="pi-tool-icon">↳</span>
        <strong>{entry.toolName ? `${entry.toolName} output` : "Tool output"}</strong>
        <ToolRouteIndicator status="streaming" onInspect={onInspect} />
      </summary>
      {!hideEmptyBody && (
        <div className="pi-entry-body pi-tool-body">
          <PiToolOutput
            key={entry.toolUseId}
            content={content}
            origin={entry.origin}
            streaming
            toolName={entry.toolName}
            sessionPreview={sessionOutputPreview}
          />
        </div>
      )}
    </details>
  );
}
