import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import type { AiSessionContext, FailedToolCallSummary } from "../lib/aiSessionContext";
import { deriveSessionElapsed, type PiSessionStatusSnapshot } from "../lib/piSessionStatus";
import {
  deriveLargestExactFileReads,
  deriveLargestExactToolResults,
  deriveLongestLastingToolCalls,
  toolInputDetail,
  type LargestFileReadRow,
  type LargestToolResultRow,
  type LongestToolCallDurationRow,
} from "../lib/cockpitGeneral";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { CockpitGeneralSessionStatusRow } from "./CockpitGeneralSessionStatusRow";
import { workspaceRelativePath } from "../utils";

function formatToolInput(name: string, input: unknown): string {
  return toolInputDetail(name, input);
}

function LargestToolResultBody({ row }: { row: LargestToolResultRow }) {
  return (
    <div className="task-cockpit-tool-call-body">
      <div className="task-cockpit-tool-call-section">
        <strong>Input</strong>
        <pre>{row.inputDetail}</pre>
      </div>
      <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
        <strong>Result</strong>
        <pre>{row.detail}</pre>
      </div>
    </div>
  );
}

function LongestToolCallBody({ row }: { row: LongestToolCallDurationRow }) {
  return (
    <div className="task-cockpit-tool-call-body">
      <div className="task-cockpit-tool-call-section">
        <strong>Input</strong>
        <pre>{row.inputDetail}</pre>
      </div>
      <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
        <strong>Result</strong>
        <pre>{row.detail}</pre>
      </div>
    </div>
  );
}

function largestFilesShownLabel(rowsLength: number, exactReadCount: number): string {
  return rowsLength === exactReadCount
    ? `${rowsLength} exact shown`
    : `${rowsLength} of ${exactReadCount} exact shown`;
}

function formatLongestToolCallsShownLabel(
  rowsLength: number,
  eligibleDurationCount: number,
): string {
  return rowsLength === eligibleDurationCount
    ? `${rowsLength} timed shown`
    : `${rowsLength} of ${eligibleDurationCount} timed shown`;
}

function formatFailedToolInput(call: FailedToolCallSummary): string {
  if (call.input !== undefined) return formatToolInput(call.name, call.input);
  return call.summary;
}

function FailedToolCallBody({ call }: { call: FailedToolCallSummary }) {
  return (
    <div className="task-cockpit-tool-call-body">
      <div className="task-cockpit-tool-call-section">
        <strong>Input</strong>
        <pre>{formatFailedToolInput(call)}</pre>
      </div>
      <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
        <strong>Result</strong>
        <pre>{call.result}</pre>
      </div>
    </div>
  );
}

export function CockpitGeneralWidgets({
  piRpcActivityLog,
  piSessionStatusSnapshot,
  aiSessionContext,
  workspaceRoot,
  onOpenReadFile,
  onAnalyzeOptimizations,
  analyzeOptimizationsDisabled,
  analyzeOptimizationsDisabledReason,
}: {
  piRpcActivityLog: PiRpcActivityEntry[];
  piSessionStatusSnapshot: PiSessionStatusSnapshot;
  aiSessionContext: AiSessionContext;
  workspaceRoot: string | null;
  onOpenReadFile: (path: string) => void;
  onAnalyzeOptimizations?: () => void;
  analyzeOptimizationsDisabled?: boolean;
  analyzeOptimizationsDisabledReason?: string | null;
}) {
  const longestToolCalls = deriveLongestLastingToolCalls(piRpcActivityLog, 10);
  const largestFileReads = deriveLargestExactFileReads(piRpcActivityLog, 10);
  const largestToolResults = deriveLargestExactToolResults(piRpcActivityLog, 10);
  const failedToolCalls = aiSessionContext.failedToolCalls;
  const sessionElapsed = deriveSessionElapsed(piRpcActivityLog);
  const contextLoads = aiSessionContext.contextLoads;
  const contextLoadTotalSize = aiSessionContext.contextLoadTotalSize;
  const longestToolCallsShownLabel = formatLongestToolCallsShownLabel(
    longestToolCalls.rows.length,
    longestToolCalls.eligibleDurationCount,
  );
  const largestFileReadsShownLabel = largestFilesShownLabel(
    largestFileReads.rows.length,
    largestFileReads.exactReadCount,
  );
  const largestToolResultsShownLabel =
    largestToolResults.rows.length === largestToolResults.exactResultCount
      ? `${largestToolResults.rows.length} exact shown`
      : `${largestToolResults.rows.length} of ${largestToolResults.exactResultCount} exact shown`;

  return (
    <div className="task-cockpit-general-stack" aria-label="General tab session overview">
      <CockpitGeneralSessionStatusRow
        snapshot={piSessionStatusSnapshot}
        elapsed={sessionElapsed}
        onAnalyzeOptimizations={onAnalyzeOptimizations}
        analyzeOptimizationsDisabled={analyzeOptimizationsDisabled}
        analyzeOptimizationsDisabledReason={analyzeOptimizationsDisabledReason}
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
                    : "Session-wide top 10 completed Pi RPC tool calls lasting 5s or longer, ranked by reliable elapsed time."}
                </p>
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
            {longestToolCalls.eligibleDurationCount === 0 ? (
              <div className="cockpit-read-files-empty">
                No completed tool calls with reliable durations captured for this Pi session.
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
                  <LazyActivityDetails
                    key={row.id}
                    className="task-cockpit-tool-call"
                    summaryClassName="task-cockpit-tool-call-summary-row"
                    summary={
                      <>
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
                        >
                          {row.durationLabel}
                        </span>
                        <span
                          className={`task-cockpit-tool-call-status${row.isError ? " error" : ""}`}
                        >
                          {row.status}
                        </span>
                        <span
                          className={`task-cockpit-tool-call-result-preview${row.isError ? " error" : ""}`}
                        >
                          {row.preview}
                        </span>
                      </>
                    }
                  >
                    <LongestToolCallBody row={row} />
                  </LazyActivityDetails>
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
                    : "Session-wide top 10 completed non-read Pi RPC tool results 2 KB or larger, ranked by exact bytes only."}
                </p>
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
                No non-read tool results captured for this Pi session.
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
                  <LazyActivityDetails
                    key={row.id}
                    className="task-cockpit-tool-call"
                    summaryClassName="task-cockpit-tool-call-summary-row"
                    summary={
                      <>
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
                        <span
                          className={`task-cockpit-tool-call-status${row.isError ? " error" : ""}`}
                        >
                          {row.status}
                        </span>
                        <span
                          className={`task-cockpit-tool-call-result-preview${row.isError ? " error" : ""}`}
                        >
                          {row.preview}
                        </span>
                      </>
                    }
                  >
                    <LargestToolResultBody row={row} />
                  </LazyActivityDetails>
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
              {failedToolCalls.length > 0 ? (
                <span className="cockpit-session-widget-count warning">
                  {failedToolCalls.length} failed
                </span>
              ) : null}
            </div>
            {failedToolCalls.length === 0 ? (
              <div className="cockpit-read-files-empty">No failures captured.</div>
            ) : (
              <div
                className="task-cockpit-tool-call-list task-cockpit-failed-tool-list"
                aria-label="Failed Pi RPC tool calls"
              >
                {failedToolCalls.map((call) => (
                  <LazyActivityDetails
                    key={`${call.id}:${call.ts}`}
                    className="task-cockpit-tool-call task-cockpit-failed-tool-call"
                    summaryClassName="task-cockpit-tool-call-summary-row"
                    summary={
                      <>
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
                      </>
                    }
                  >
                    <FailedToolCallBody call={call} />
                  </LazyActivityDetails>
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
                  {largestFileReads.completedReadCount === 0
                    ? "Completed read-equivalent file results appear here once exact sizes are available."
                    : "Session-wide top 10 files 2 KB or larger, ranked by aggregate exact bytes returned from successful read-equivalent results."}
                </p>
              </div>
              {largestFileReads.completedReadCount > 0 ? (
                <div
                  className="cockpit-session-widget-count-group"
                  aria-label="Largest files read totals"
                >
                  <span className="cockpit-session-widget-count">{largestFileReadsShownLabel}</span>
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
                </div>
              ) : null}
            </div>
            {largestFileReads.completedReadCount === 0 ? (
              <div className="cockpit-read-files-empty">
                No read-equivalent file results captured for this Pi session.
              </div>
            ) : largestFileReads.exactReadCount === 0 ? (
              <div className="cockpit-read-files-empty">
                File reads exist, but none have exact size data available.
              </div>
            ) : largestFileReads.rows.length === 0 ? (
              <div className="cockpit-read-files-empty">
                File reads exist, but none are 2 KB or larger with exact size data.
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
                      title={`Open ${workspaceRelativePath(read.filePath, workspaceRoot)}`}
                    >
                      <span className="cockpit-read-file-name">{read.fileName}</span>
                      <span className="cockpit-read-file-path">
                        {workspaceRelativePath(read.filePath, workspaceRoot)}
                      </span>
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
                    : "Skills, slash-command docs, AGENTS.md, and Pivan task/epic files detected from read tool activity."}
                </p>
              </div>
              {contextLoads.length > 0 ? (
                <div
                  className="cockpit-session-widget-count-group"
                  aria-label="Context files read totals"
                >
                  <span className="cockpit-session-widget-count">
                    {contextLoads.length} item{contextLoads.length === 1 ? "" : "s"}
                  </span>
                  <span className="cockpit-session-widget-count">
                    Total {contextLoadTotalSize.label}
                  </span>
                </div>
              ) : null}
            </div>
            {contextLoads.length === 0 ? (
              <div className="cockpit-read-files-empty">
                No skills, commands, or Pivan context files read yet.
              </div>
            ) : (
              <div className="task-cockpit-skill-list">
                {contextLoads.map((load) => (
                  <article
                    key={`${load.kind}:${load.path}`}
                    className="task-cockpit-skill-row cockpit-read-file-row"
                  >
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
