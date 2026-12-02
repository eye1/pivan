import { useMemo } from "react";
import { deriveNohupCalls } from "../domain/nohupCalls";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiSessionTiming } from "../../../shared/piSessionTiming";
import {
  formatBytes,
  type AiSessionContext,
  type ReadBasis,
} from "../../../shared/aiSessionContext";
import {
  deriveSessionRangeElapsed,
  type PiSessionStatusSnapshot,
} from "../../../shared/piSessionStatus";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
  sortContextLoadsByReadSize,
  type LargestFileReadRow,
} from "../domain/cockpitGeneral";
import type { CockpitWidgetAnalysisAction } from "../hooks/useCockpitWidgetAnalysisAction";
import { WIDGET_ANALYSES, type CockpitAnalysisWidget } from "../model/cockpitWidgetAnalysisPrompt";
import { CockpitCallStatistics } from "./CockpitCallStatistics";
import { unambiguousWorkspaceRelativePath, workspaceRelativePath } from "../../../utils";

function largestFilesShownLabel(rowsLength: number, sizedFileCount: number): string {
  return rowsLength === sizedFileCount
    ? `${rowsLength} shown`
    : `${rowsLength} of ${sizedFileCount} shown`;
}

const INFERRED_READ_TOOLTIP = "Estimated from a Bash command; size from the file and line range.";

function ReadFileName({ name, basis }: { name: string; basis: ReadBasis }) {
  return (
    <span className="cockpit-read-file-title">
      <span className="cockpit-read-file-name">{name}</span>
      {basis === "inferred" ? (
        <span className="cockpit-read-file-basis-tag" title={INFERRED_READ_TOOLTIP}>
          Inferred
        </span>
      ) : null}
    </span>
  );
}

/** "≈ 12 KB inferred", with any estimated reads whose size is unknown. */
function inferredTotalLabel(sizeLabel: string | null, unavailable: number): string {
  const unknown = unavailable > 0 ? `${unavailable} size unavailable` : "";
  if (sizeLabel === null) return `Inferred: ${unknown || "size unavailable"}`;
  return `${sizeLabel} inferred${unknown ? ` · ${unknown}` : ""}`;
}

function formatLongestToolCallsShownLabel(
  rowsLength: number,
  eligibleDurationCount: number,
): string {
  return rowsLength === eligibleDurationCount
    ? `${rowsLength} shown`
    : `${rowsLength} of ${eligibleDurationCount} shown`;
}

export function CockpitGeneralWidgets({
  piRpcActivityLog,
  activityAvailable = true,
  activityRange,
  piSessionStatusSnapshot,
  responseMeasurement,
  contextComposition,
  timing,
  timingIdentity,
  timingBoundary,
  aiSessionContext,
  workspaceRoot,
  onOpenReadFile,
  onInspectTool,
  analysisAction,
}: {
  analysisAction?: Pick<CockpitWidgetAnalysisAction, "visible" | "disabledReason" | "onAnalyze">;
  piRpcActivityLog: PiRpcActivityEntry[];
  activityAvailable?: boolean;
  activityRange?: import("../../../shared/piActivity").PiSessionActivityRange | null;
  piSessionStatusSnapshot: PiSessionStatusSnapshot;
  responseMeasurement?: PiResponseObservation | null;
  contextComposition?: import("../../../shared/contextComposition").ContextComposition | null;
  timing?: PiSessionTiming | null;
  timingIdentity?: string;
  timingBoundary?: string;
  aiSessionContext: AiSessionContext;
  workspaceRoot: string | null;
  onOpenReadFile: (path: string) => void;
  onInspectTool: (toolId: string) => void;
}) {
  const nohupCalls = useMemo(
    () => (activityAvailable ? deriveNohupCalls(piRpcActivityLog) : null),
    [activityAvailable, piRpcActivityLog],
  );
  const longestToolCalls = deriveLongestLastingToolCalls(piRpcActivityLog, 10);
  const largestFileReads = deriveLargestExactFileReads(piRpcActivityLog, null);
  const readPaths = new Set(largestFileReads.rows.map((row) => row.filePath));
  const readPathLabel = (path: string) =>
    unambiguousWorkspaceRelativePath(path, workspaceRoot, readPaths);
  const largestToolResults = deriveLargestExactToolResults(piRpcActivityLog, 10);
  const failedToolCalls = aiSessionContext.failedToolCalls;
  const sessionElapsed = deriveSessionRangeElapsed(activityRange);
  const contextLoads = sortContextLoadsByReadSize(aiSessionContext.contextLoads);
  const contextLoadTotalSize = aiSessionContext.contextLoadTotalSize;
  const contextLoadInferredTotalSize = aiSessionContext.contextLoadInferredTotalSize;
  const hasExactContextLoads = contextLoads.some((load) => load.basis === "exact");
  const hasInferredContextLoads = contextLoads.some((load) => load.basis === "inferred");
  const hasFileReads =
    largestFileReads.completedReadCount > 0 || largestFileReads.inferredReadCount > 0;
  const hasInferredFileReads = largestFileReads.inferredReadCount > 0;
  const sizedFileCount = largestFileReads.exactReadCount + largestFileReads.inferredFileCount;
  const longestToolCallsShownLabel = formatLongestToolCallsShownLabel(
    longestToolCalls.rows.length,
    longestToolCalls.eligibleDurationCount,
  );
  const largestFileReadsShownLabel = largestFilesShownLabel(
    largestFileReads.rows.length,
    sizedFileCount,
  );
  const largestToolResultsShownLabel =
    largestToolResults.rows.length === largestToolResults.exactResultCount
      ? `${largestToolResults.rows.length} shown`
      : `${largestToolResults.rows.length} of ${largestToolResults.exactResultCount} shown`;

  const analysisButton = (widget: CockpitAnalysisWidget, hasRows: boolean) =>
    analysisAction?.visible ? (
      <button
        type="button"
        className="editor-action-btn"
        aria-label={`Analyze ${WIDGET_ANALYSES[widget].label.toLowerCase()}`}
        title={
          analysisAction.disabledReason ??
          (hasRows
            ? `Analyze ${WIDGET_ANALYSES[widget].label.toLowerCase()}`
            : "No eligible evidence in this widget.")
        }
        disabled={Boolean(analysisAction.disabledReason) || !hasRows}
        onClick={() => void analysisAction.onAnalyze(widget)}
      >
        <span aria-hidden="true">🔧</span>
      </button>
    ) : null;

  return (
    <div className="task-cockpit-general-stack" aria-label="General tab session overview">
      <CockpitCallStatistics
        statistics={responseMeasurement?.measurement.callStatistics}
        cost={piSessionStatusSnapshot.sessionCost}
        usage={piSessionStatusSnapshot.sessionUsage}
        compactionCount={piSessionStatusSnapshot.sessionCompactionCount}
        userMessageCount={piSessionStatusSnapshot.sessionUserMessageCount}
        elapsed={sessionElapsed}
        timing={timing}
        timingPresentation={{
          identity: timingIdentity,
          boundary: timingBoundary,
          activityRange,
          measurement: responseMeasurement?.measurement,
        }}
        contextComposition={contextComposition}
        nohupCalls={nohupCalls}
        onInspectTool={onInspectTool}
      />
      <div className="task-cockpit-general-grid" aria-label="General tab grouped session overview">
        <div
          className="task-cockpit-general-column task-cockpit-general-tools-column"
          aria-label="Tool call widgets"
        >
          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-longest task-cockpit-longest-tools-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Longest lasting tool calls</h3>
                <p>
                  {longestToolCalls.eligibleDurationCount === 0
                    ? "Completed Pi RPC tool calls appear here once reliable duration data is available."
                    : "Top 10 completed Pi RPC tool calls lasting 5s or longer."}
                </p>
              </div>
              <div className="cockpit-session-widget-count-group">
                {analysisButton("longestToolCalls", longestToolCalls.rows.length > 0)}
                {longestToolCalls.eligibleDurationCount > 0 ? (
                  <div
                    className="cockpit-session-widget-count-group"
                    aria-label="Longest lasting tool call totals"
                  >
                    <span className="cockpit-session-widget-count">
                      {longestToolCallsShownLabel}
                    </span>
                  </div>
                ) : null}
              </div>
            </div>
            {longestToolCalls.eligibleDurationCount === 0 ? (
              <div className="cockpit-read-files-empty">
                No completed tool calls with reliable durations captured for this AI session.
              </div>
            ) : longestToolCalls.rows.length === 0 ? (
              <div className="cockpit-read-files-empty">
                Tool calls completed, but none lasted 5s or longer.
              </div>
            ) : (
              <div
                className="task-cockpit-tool-call-list"
                aria-label="Longest lasting Pi RPC tool calls"
              >
                {longestToolCalls.rows.map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    className="task-cockpit-tool-call task-cockpit-tool-call-summary-row"
                    title="Inspect tool call in AI Trace"
                    aria-label={`Inspect ${row.name} in AI Trace: ${row.inputSummary}`}
                    onClick={() => onInspectTool(row.toolId)}
                  >
                    <span className="task-cockpit-tool-call-headline">
                      <span className="task-cockpit-tool-call-name">{row.name}</span>
                      <span className="task-cockpit-tool-call-kind">{row.kind}</span>
                    </span>
                    <span className="task-cockpit-tool-call-summary">
                      {row.filePath
                        ? workspaceRelativePath(row.filePath, workspaceRoot)
                        : row.inputSummary}
                    </span>
                    <span
                      className={`task-cockpit-duration-badge${row.isError ? " error" : ""}`}
                      title={
                        row.durationBasis === "native-execution"
                          ? "Pi-measured tool execution (monotonic elapsed time); excludes argument preparation, not CPU time."
                          : "Observed elapsed time from tool preparation/start to result; may include argument preparation and delivery delay, not CPU time."
                      }
                    >
                      {row.durationLabel}
                    </span>
                    <span className={`task-cockpit-tool-call-status${row.isError ? " error" : ""}`}>
                      {row.status}
                    </span>
                    <span
                      className={`task-cockpit-tool-call-result-preview${row.isError ? " error" : ""}`}
                    >
                      {row.preview}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-tools task-cockpit-largest-results-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Largest tool results</h3>
                <p>
                  {largestToolResults.completedResultCount === 0
                    ? "Completed non-read Pi RPC tool results appear here once exact result sizes are available."
                    : "Top 10 completed non-read Pi RPC tool results 2 KB or larger."}
                </p>
              </div>
              <div className="cockpit-session-widget-count-group">
                {analysisButton("largestToolResults", largestToolResults.rows.length > 0)}
                {largestToolResults.completedResultCount > 0 ? (
                  <div
                    className="cockpit-session-widget-count-group"
                    aria-label="Largest tool result totals"
                  >
                    <span className="cockpit-session-widget-count">
                      {largestToolResultsShownLabel}
                    </span>
                    {largestToolResults.exactResultCount > 0 ? (
                      <span className="cockpit-session-widget-count">
                        Total {largestToolResults.totalExactSizeLabel}
                      </span>
                    ) : null}
                    {largestToolResults.unavailableResultCount > 0 ? (
                      <span className="cockpit-session-widget-count">
                        {largestToolResults.unavailableResultCount} session result
                        {largestToolResults.unavailableResultCount === 1 ? "" : "s"} size
                        unavailable
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
            {largestToolResults.completedResultCount === 0 ? (
              <div className="cockpit-read-files-empty">
                No non-read tool results captured for this AI session.
              </div>
            ) : largestToolResults.exactResultCount === 0 ? (
              <div className="cockpit-read-files-empty">
                Tool results exist, but none have exact result-size data available.
              </div>
            ) : largestToolResults.rows.length === 0 ? (
              <div className="cockpit-read-files-empty">
                Tool results exist, but none are 2 KB or larger with exact result-size data.
              </div>
            ) : (
              <div
                className="task-cockpit-tool-call-list"
                aria-label="Largest exact Pi RPC tool results"
              >
                {largestToolResults.rows.map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    className="task-cockpit-tool-call task-cockpit-tool-call-summary-row"
                    title="Inspect tool call in AI Trace"
                    aria-label={`Inspect ${row.name} in AI Trace: ${row.inputSummary}`}
                    onClick={() => onInspectTool(row.toolId)}
                  >
                    <span className="task-cockpit-tool-call-headline">
                      <span className="task-cockpit-tool-call-name">{row.name}</span>
                      <span className="task-cockpit-tool-call-kind">{row.kind}</span>
                    </span>
                    <span className="task-cockpit-tool-call-summary">
                      {row.filePath
                        ? workspaceRelativePath(row.filePath, workspaceRoot)
                        : row.inputSummary}
                    </span>
                    <span
                      className={`task-cockpit-result-size-badge${row.isError ? " error" : ""}`}
                    >
                      {row.sizeLabel}
                    </span>
                    <span className={`task-cockpit-tool-call-status${row.isError ? " error" : ""}`}>
                      {row.status}
                    </span>
                    <span
                      className={`task-cockpit-tool-call-result-preview${row.isError ? " error" : ""}`}
                    >
                      {row.preview}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-failed task-cockpit-failed-tools-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Failed tool calls</h3>
                <p>
                  {failedToolCalls.length === 0
                    ? "No failed Pi tool calls in this session."
                    : "Errors that may need operator attention."}
                </p>
              </div>
              <div className="cockpit-session-widget-count-group">
                {analysisButton("failedToolCalls", failedToolCalls.length > 0)}
                {failedToolCalls.length > 0 ? (
                  <span className="cockpit-session-widget-count warning">
                    {failedToolCalls.length} failed
                  </span>
                ) : null}
              </div>
            </div>
            {failedToolCalls.length === 0 ? (
              <div className="cockpit-read-files-empty">No failures captured.</div>
            ) : (
              <div
                className="task-cockpit-tool-call-list task-cockpit-failed-tool-list"
                aria-label="Failed Pi RPC tool calls"
              >
                {failedToolCalls.map((call) => (
                  <button
                    type="button"
                    key={`${call.id}:${call.ts}`}
                    className="task-cockpit-tool-call task-cockpit-failed-tool-call task-cockpit-tool-call-summary-row"
                    title="Inspect tool call in AI Trace"
                    aria-label={`Inspect failed ${call.name} in AI Trace: ${call.summary}`}
                    onClick={() => onInspectTool(call.toolId)}
                  >
                    <span className="task-cockpit-tool-call-headline">
                      <span className="task-cockpit-tool-call-name">{call.name}</span>
                      <span className="task-cockpit-tool-call-kind">failed</span>
                    </span>
                    <span className="task-cockpit-tool-call-summary">
                      {workspaceRelativePath(call.filePath ?? call.summary, workspaceRoot)}
                    </span>
                    <span className="task-cockpit-tool-call-status error">error</span>
                    <span className="task-cockpit-tool-call-result-preview error">
                      {call.result}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <div
          className="task-cockpit-general-column task-cockpit-general-reads-column"
          aria-label="Read and file widgets"
        >
          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-markdown task-cockpit-largest-files-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Largest files read</h3>
                <p>
                  {!hasFileReads
                    ? "Completed read-equivalent file results appear here once exact sizes are available."
                    : hasInferredFileReads
                      ? "Read files 5 KB or larger, ranked by aggregate size."
                      : "Read files 5 KB or larger, ranked by aggregate exact bytes."}
                </p>
              </div>
              <div className="cockpit-session-widget-count-group">
                {analysisButton("largestFileReads", largestFileReads.rows.length > 0)}
                {hasFileReads ? (
                  <div
                    className="cockpit-session-widget-count-group"
                    aria-label="Largest files read totals"
                  >
                    <span className="cockpit-session-widget-count">
                      {largestFileReadsShownLabel}
                    </span>
                    {largestFileReads.exactReadCount > 0 ? (
                      <span className="cockpit-session-widget-count">
                        Total {largestFileReads.totalExactSizeLabel}
                      </span>
                    ) : null}
                    {largestFileReads.unavailableReadCount > 0 ? (
                      <span className="cockpit-session-widget-count">
                        {largestFileReads.unavailableReadCount} read
                        {largestFileReads.unavailableReadCount === 1 ? "" : "s"} size unavailable
                      </span>
                    ) : null}
                    {hasInferredFileReads ? (
                      <span className="cockpit-session-widget-count" title={INFERRED_READ_TOOLTIP}>
                        {inferredTotalLabel(
                          largestFileReads.totalInferredSizeLabel,
                          largestFileReads.unavailableInferredReadCount,
                        )}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
            {!hasFileReads ? (
              <div className="cockpit-read-files-empty">
                No read-equivalent file results captured for this AI session.
              </div>
            ) : sizedFileCount === 0 ? (
              <div className="cockpit-read-files-empty">
                {hasInferredFileReads
                  ? "File reads exist, but none have size data available."
                  : "File reads exist, but none have exact size data available."}
              </div>
            ) : largestFileReads.rows.length === 0 ? (
              <div className="cockpit-read-files-empty">
                {hasInferredFileReads
                  ? "File reads exist, but none are 5 KB or larger."
                  : "File reads exist, but none are 5 KB or larger with exact size data."}
              </div>
            ) : (
              <div className="task-cockpit-skill-list" aria-label="Largest files read">
                {largestFileReads.rows.map((read: LargestFileReadRow) => (
                  <article key={read.id} className="task-cockpit-skill-row cockpit-read-file-row">
                    <button
                      type="button"
                      className="cockpit-read-file-main cockpit-read-file-open-button"
                      onClick={() => onOpenReadFile(read.filePath)}
                      aria-label={`Open ${read.fileName}${read.basis === "inferred" ? " (inferred)" : ""}`}
                      title={`Open ${readPathLabel(read.filePath)}`}
                    >
                      <ReadFileName name={read.fileName} basis={read.basis} />
                      <span className="cockpit-read-file-path">{readPathLabel(read.filePath)}</span>
                    </button>
                    <span className="cockpit-read-file-meta">
                      <span className="cockpit-read-file-meta-part">
                        {read.readCount} read{read.readCount === 1 ? "" : "s"}
                      </span>{" "}
                      <span className="cockpit-read-file-meta-separator">·</span>{" "}
                      <span className="task-cockpit-result-size-badge">{read.sizeLabel}</span>
                    </span>
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-context task-cockpit-skills-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Context files read</h3>
                <p>
                  {contextLoads.length === 0
                    ? "No skill, command, or Pivan context files detected in read activity."
                    : "Skills and Pivan task/epic files read."}
                </p>
              </div>
              <div className="cockpit-session-widget-count-group">
                {analysisButton("contextLoads", contextLoads.length > 0)}
                {contextLoads.length > 0 ? (
                  <div
                    className="cockpit-session-widget-count-group"
                    aria-label="Context files read totals"
                  >
                    <span className="cockpit-session-widget-count">
                      {contextLoads.length} item{contextLoads.length === 1 ? "" : "s"}
                    </span>
                    {hasExactContextLoads ? (
                      <span className="cockpit-session-widget-count">
                        Total {contextLoadTotalSize.label}
                      </span>
                    ) : null}
                    {hasInferredContextLoads ? (
                      <span className="cockpit-session-widget-count" title={INFERRED_READ_TOOLTIP}>
                        {inferredTotalLabel(
                          contextLoadInferredTotalSize.availableReads > 0
                            ? `≈ ${formatBytes(contextLoadInferredTotalSize.bytes)}`
                            : null,
                          contextLoadInferredTotalSize.unavailableReads,
                        )}
                      </span>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>
            {contextLoads.length === 0 ? (
              <div className="cockpit-read-files-empty">
                No skills, commands, or Pivan context files read yet.
              </div>
            ) : (
              <div className="task-cockpit-skill-list">
                {contextLoads.map((load) => (
                  <article
                    key={`${load.basis}:${load.kind}:${load.path}`}
                    className="task-cockpit-skill-row cockpit-read-file-row"
                  >
                    <button
                      type="button"
                      className="cockpit-read-file-main cockpit-read-file-open-button"
                      onClick={() => onOpenReadFile(load.path)}
                      aria-label={`Open ${load.name}${load.basis === "inferred" ? " (inferred)" : ""}`}
                      title={`Open ${workspaceRelativePath(load.path, workspaceRoot)}`}
                    >
                      <ReadFileName name={load.name} basis={load.basis} />
                      <span className="cockpit-read-file-path">
                        {workspaceRelativePath(load.path, workspaceRoot)}
                      </span>
                    </button>
                    <span className="cockpit-read-file-meta">
                      <span className="cockpit-read-file-meta-part">{load.kind}</span>{" "}
                      <span className="cockpit-read-file-meta-separator">·</span>{" "}
                      <span className="cockpit-read-file-meta-part">
                        {load.readCount} read{load.readCount === 1 ? "" : "s"}
                      </span>{" "}
                      <span className="cockpit-read-file-meta-separator">·</span>{" "}
                      <span className="task-cockpit-result-size-badge">{load.size.label}</span>
                    </span>
                  </article>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
