import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { deriveNohupCalls } from "../domain/nohupCalls";
import type { PiResponseObservation } from "../../../shared/piResponseMeasurement";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { PiSessionTiming } from "../../../shared/piSessionTiming";
import {
  formatBytes,
  type AiSessionContext,
  type ContextLoadSizeSummary,
} from "../../../shared/aiSessionContext";
import {
  deriveSessionRangeElapsed,
  type PiSessionStatusSnapshot,
} from "../../../shared/piSessionStatus";
import {
  deriveLargestFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
  sortContextLoadsByReadSize,
  type LargestFileReadRow,
} from "../domain/cockpitGeneral";
import { CockpitCallStatistics } from "./CockpitCallStatistics";
import { CockpitWastedToolCallsWidget } from "./CockpitWastedToolCallsWidget";
import { unambiguousWorkspaceRelativePath, workspaceRelativePath } from "../../../utils";

function shownCount(rowsLength: number, eligibleCount: number): string {
  return rowsLength === eligibleCount
    ? `${rowsLength} shown`
    : `${rowsLength} of ${eligibleCount} shown`;
}

function ReadSize({ size, total = false }: { size: ContextLoadSizeSummary; total?: boolean }) {
  const [tooltip, setTooltip] = useState<{ right: number; top?: number; bottom?: number } | null>(
    null,
  );
  useEffect(() => {
    if (!tooltip) return;
    const dismiss = () => setTooltip(null);
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismiss();
    };
    document.addEventListener("keydown", escape);
    document.addEventListener("scroll", dismiss, true);
    window.addEventListener("resize", dismiss);
    return () => {
      document.removeEventListener("keydown", escape);
      document.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("resize", dismiss);
    };
  }, [tooltip]);

  const prefix = total ? "Total " : "";
  const estimated = size.estimatedReads > 0;
  const mixed = estimated && size.estimatedReads < size.availableReads;
  const amount = size.availableReads > 0 ? formatBytes(size.bytes) : "size unavailable";
  const explanation = mixed
    ? "Includes an estimate from Bash commands, checked against their output."
    : "Estimated from Bash commands and checked against their output.";
  const breakdown =
    total && mixed
      ? ` Exact: ${formatBytes(size.bytes - size.estimatedBytes)}. Estimated: ${formatBytes(size.estimatedBytes)}.`
      : "";
  const detail = `${prefix}${mixed ? "" : "approximately "}${amount}. ${explanation}${breakdown}`;
  const reveal = (event: { currentTarget: Element }) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const right = Math.max(8, window.innerWidth - Math.max(rect.right, 288));
    setTooltip({
      right,
      ...(window.innerHeight - rect.bottom >= 96
        ? { top: rect.bottom }
        : { bottom: window.innerHeight - rect.top }),
    });
  };

  return (
    <span
      className={total ? "cockpit-session-widget-count" : "task-cockpit-result-size-badge"}
      tabIndex={estimated ? 0 : undefined}
      onFocus={estimated ? reveal : undefined}
      onMouseEnter={estimated ? reveal : undefined}
      onBlur={() => setTooltip(null)}
      onMouseLeave={(event) => {
        if (document.activeElement !== event.currentTarget) setTooltip(null);
      }}
    >
      <span aria-hidden={estimated || undefined}>
        {prefix}
        {estimated ? "≈ " : ""}
        {amount}
      </span>
      {estimated && <span className="cockpit-read-size-screen-reader">{detail}</span>}
      {estimated &&
        tooltip &&
        createPortal(
          <span className="cockpit-read-size-tooltip" aria-hidden="true" style={tooltip}>
            {detail}
          </span>,
          document.body,
        )}
    </span>
  );
}

function ReadSizeTotal({ size }: { size: ContextLoadSizeSummary }) {
  return (
    <>
      {size.availableReads > 0 && <ReadSize size={size} total />}
      {size.unavailableReads > 0 && (
        <span className="cockpit-session-widget-count">
          {size.unavailableReads} read{size.unavailableReads === 1 ? "" : "s"} size unavailable
        </span>
      )}
    </>
  );
}

function longestToolCallsEmptyMessage(eligibleDurationCount: number, rowCount: number) {
  if (eligibleDurationCount === 0) return "No finished tool calls with a recorded duration yet.";
  return rowCount === 0 ? "No tool calls lasted 20s or longer." : null;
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
}: {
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
  const longestToolCalls = deriveLongestLastingToolCalls(piRpcActivityLog, null);
  const largestFileReads = deriveLargestFileReads(piRpcActivityLog, null);
  const readPaths = new Set(largestFileReads.rows.map((row) => row.filePath));
  const readPathLabel = (path: string) =>
    unambiguousWorkspaceRelativePath(path, workspaceRoot, readPaths);
  const contextLoads = sortContextLoadsByReadSize(aiSessionContext.contextLoads);
  const largestToolResults = deriveLargestExactToolResults(
    piRpcActivityLog,
    [...readPaths, ...contextLoads.map((load) => load.path)],
    null,
  );
  const sessionElapsed = deriveSessionRangeElapsed(activityRange);
  const hasFileReads = largestFileReads.completedReadCount > 0;
  const { sizedFileCount } = largestFileReads;
  const longestToolCallsShownLabel = shownCount(
    longestToolCalls.rows.length,
    longestToolCalls.eligibleDurationCount,
  );
  const longestToolCallsEmpty = longestToolCallsEmptyMessage(
    longestToolCalls.eligibleDurationCount,
    longestToolCalls.rows.length,
  );
  const largestFileReadsShownLabel = shownCount(largestFileReads.rows.length, sizedFileCount);
  const largestToolResultsShownLabel = shownCount(
    largestToolResults.rows.length,
    largestToolResults.exactResultCount,
  );

  return (
    <div className="task-cockpit-general-stack" aria-label="Indicators session overview">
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
        currentModel={piSessionStatusSnapshot.currentModel}
        currentThinkingLevel={piSessionStatusSnapshot.currentThinkingLevel}
        nohupCalls={nohupCalls}
        onInspectTool={onInspectTool}
      />
      <div className="task-cockpit-general-grid" aria-label="Indicators lists">
        <div
          className="task-cockpit-general-column task-cockpit-general-tools-column"
          aria-label="Tool calls and results"
        >
          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-longest task-cockpit-longest-tools-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Longest lasting tool calls</h3>
                <p>Tool calls that took 20s or longer.</p>
              </div>
              {longestToolCalls.eligibleDurationCount > 0 ? (
                <div
                  className="cockpit-session-widget-count-group"
                  aria-label="Longest lasting tool call totals"
                >
                  <span className="cockpit-session-widget-count">{longestToolCallsShownLabel}</span>
                </div>
              ) : null}
            </div>
            {longestToolCallsEmpty ? (
              <div className="cockpit-read-files-empty">{longestToolCallsEmpty}</div>
            ) : (
              <div className="task-cockpit-tool-call-list" aria-label="Longest lasting tool calls">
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
                <p>Tool results 5 KB or larger, excluding reads shown separately.</p>
              </div>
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
                      {largestToolResults.unavailableResultCount === 1 ? "" : "s"} size unavailable
                    </span>
                  ) : null}
                </div>
              ) : null}
            </div>
            {largestToolResults.completedResultCount === 0 ? (
              <div className="cockpit-read-files-empty">
                No tool results to list here yet. File reads are listed separately.
              </div>
            ) : largestToolResults.exactResultCount === 0 ? (
              <div className="cockpit-read-files-empty">
                The sizes of these tool results are unknown.
              </div>
            ) : largestToolResults.rows.length === 0 ? (
              <div className="cockpit-read-files-empty">
                No tool results with a known size are 5 KB or larger.
              </div>
            ) : (
              <div className="task-cockpit-tool-call-list" aria-label="Largest tool results">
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

          <CockpitWastedToolCallsWidget
            aiSessionContext={aiSessionContext}
            workspaceRoot={workspaceRoot}
            onInspectTool={onInspectTool}
          />
        </div>

        <div
          className="task-cockpit-general-column task-cockpit-general-reads-column"
          aria-label="Files read"
        >
          <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-markdown task-cockpit-largest-files-widget">
            <div className="cockpit-session-widget-header">
              <div>
                <h3>Largest files read</h3>
                <p>Files with 5 KB or more read, adding up repeated reads.</p>
              </div>
              {hasFileReads ? (
                <div
                  className="cockpit-session-widget-count-group"
                  aria-label="Largest files read totals"
                >
                  <span className="cockpit-session-widget-count">{largestFileReadsShownLabel}</span>
                  <ReadSizeTotal size={largestFileReads.total} />
                </div>
              ) : null}
            </div>
            {!hasFileReads ? (
              <div className="cockpit-read-files-empty">No other files read yet.</div>
            ) : sizedFileCount === 0 ? (
              <div className="cockpit-read-files-empty">
                The sizes of these file reads are unknown.
              </div>
            ) : largestFileReads.rows.length === 0 ? (
              <div className="cockpit-read-files-empty">
                No file reads with a known size add up to 5 KB.
              </div>
            ) : (
              <div className="task-cockpit-skill-list" aria-label="Largest files read">
                {largestFileReads.rows.map((read: LargestFileReadRow) => (
                  <article key={read.id} className="task-cockpit-skill-row cockpit-read-file-row">
                    <button
                      type="button"
                      className="cockpit-read-file-main cockpit-read-file-open-button"
                      onClick={() => onOpenReadFile(read.filePath)}
                      aria-label={`Open ${read.fileName}`}
                      title={`Open ${readPathLabel(read.filePath)}`}
                    >
                      <span className="cockpit-read-file-name">{read.fileName}</span>
                      <span className="cockpit-read-file-path">{readPathLabel(read.filePath)}</span>
                    </button>
                    <span className="cockpit-read-file-meta">
                      <span className="cockpit-read-file-meta-part">
                        {read.readCount} read{read.readCount === 1 ? "" : "s"}
                      </span>{" "}
                      <span className="cockpit-read-file-meta-separator">·</span>{" "}
                      <ReadSize size={read.size} />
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
                <p>Skills, command files, project guidance, and task or epic files.</p>
              </div>
              {contextLoads.length > 0 ? (
                <div
                  className="cockpit-session-widget-count-group"
                  aria-label="Context files read totals"
                >
                  <span className="cockpit-session-widget-count">
                    {contextLoads.length} item{contextLoads.length === 1 ? "" : "s"}
                  </span>
                  <ReadSizeTotal size={aiSessionContext.contextLoadTotalSize} />
                </div>
              ) : null}
            </div>
            {contextLoads.length === 0 ? (
              <div className="cockpit-read-files-empty">No context files read yet.</div>
            ) : (
              <div className="task-cockpit-skill-list">
                {contextLoads.map((load) => (
                  <article key={load.path} className="task-cockpit-skill-row cockpit-read-file-row">
                    <button
                      type="button"
                      className="cockpit-read-file-main cockpit-read-file-open-button"
                      onClick={() => onOpenReadFile(load.path)}
                      aria-label={`Open ${load.name}`}
                      title={`Open ${workspaceRelativePath(load.path, workspaceRoot)}`}
                    >
                      <span className="cockpit-read-file-name">{load.name}</span>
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
                      <ReadSize size={load.size} />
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
