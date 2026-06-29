import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import type { AiSessionContext, FailedToolCallSummary } from "../lib/aiSessionContext";
import {
  deriveLargestExactToolResults,
  toolInputDetail,
  type LargestToolResultRow,
} from "../lib/cockpitGeneral";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { workspaceRelativePath } from "../utils";

export interface CockpitSessionToolbarModel {
  piSessionLabel: string | null;
  taskLabel: string | null;
  liveCockpitSessionId: number | null;
  livePiRpcSessionId: string | null;
  sessionPath: string | null;
}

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

function SessionContextToolbar({ model }: { model: CockpitSessionToolbarModel }) {
  const sessionLabel = model.piSessionLabel ?? "No live Pi session";
  const taskLabel = model.taskLabel ?? "No task associated";
  const cockpitSession =
    model.liveCockpitSessionId === null
      ? "Cockpit ID unavailable"
      : `Cockpit ID ${model.liveCockpitSessionId}`;
  const rpcSession = model.livePiRpcSessionId
    ? `Pi RPC ID ${model.livePiRpcSessionId}`
    : "Pi RPC ID unavailable";
  const sessionPath = model.sessionPath ?? "Session file path unavailable/loading";

  return (
    <section
      className="cockpit-session-widget task-cockpit-session-context-toolbar"
      aria-label="Live session context"
    >
      <div className="task-cockpit-session-context-primary">
        <span className="task-cockpit-session-context-kicker">Live session</span>
        <strong title={sessionLabel}>{sessionLabel}</strong>
      </div>
      <div className="task-cockpit-session-context-items">
        <span title={taskLabel}>{taskLabel}</span>
        <span>{cockpitSession}</span>
        <span title={rpcSession}>{rpcSession}</span>
        <span className="task-cockpit-session-context-path" title={sessionPath}>
          {sessionPath}
        </span>
      </div>
    </section>
  );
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
  aiSessionContext,
  workspaceRoot,
  sessionToolbar,
  onOpenReadFile,
}: {
  piRpcActivityLog: PiRpcActivityEntry[];
  aiSessionContext: AiSessionContext;
  workspaceRoot: string | null;
  sessionToolbar: CockpitSessionToolbarModel;
  onOpenReadFile: (path: string) => void;
}) {
  const largestToolResults = deriveLargestExactToolResults(piRpcActivityLog, 10);
  const failedToolCalls = aiSessionContext.failedToolCalls;
  const contextLoads = aiSessionContext.contextLoads;
  const contextLoadTotalSize = aiSessionContext.contextLoadTotalSize;
  const markdownReads = aiSessionContext.markdownReads;
  const markdownReadTotalSize = aiSessionContext.markdownReadTotalSize;

  return (
    <div className="task-cockpit-general-stack" aria-label="General tab session overview">
      <SessionContextToolbar model={sessionToolbar} />
      <div
        className="task-cockpit-general-grid"
        aria-label="General tab four-quadrant session overview"
      >
        <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-markdown task-cockpit-markdown-reads-widget">
          <div className="cockpit-session-widget-header">
            <div>
              <h3>Markdown files read</h3>
              <p>
                {markdownReads.length === 0
                  ? "No Markdown read tool activity detected in this session."
                  : "Successful Markdown file reads, excluding skills and slash commands."}
              </p>
            </div>
            {markdownReads.length > 0 ? (
              <div className="cockpit-session-widget-count-group" aria-label="Markdown read totals">
                <span className="cockpit-session-widget-count">
                  {markdownReads.length} file{markdownReads.length === 1 ? "" : "s"}
                </span>
                <span className="cockpit-session-widget-count">
                  Total {markdownReadTotalSize.label}
                </span>
              </div>
            ) : null}
          </div>
          {markdownReads.length === 0 ? (
            <div className="cockpit-read-files-empty">No Markdown files read yet.</div>
          ) : (
            <div className="task-cockpit-skill-list" aria-label="Markdown files read">
              {markdownReads.map((read) => (
                <article key={read.path} className="task-cockpit-skill-row cockpit-read-file-row">
                  <button
                    type="button"
                    className="cockpit-read-file-main cockpit-read-file-open-button"
                    onClick={() => onOpenReadFile(read.path)}
                    aria-label={`Open ${read.name}`}
                    title={`Open ${workspaceRelativePath(read.path, workspaceRoot)}`}
                  >
                    <span className="cockpit-read-file-name">{read.name}</span>
                    <span className="cockpit-read-file-path">
                      {workspaceRelativePath(read.path, workspaceRoot)}
                    </span>
                  </button>
                  <span className="cockpit-read-file-meta">
                    <span className="cockpit-read-file-meta-part">
                      {read.readCount} read{read.readCount === 1 ? "" : "s"}
                    </span>{" "}
                    <span className="cockpit-read-file-meta-separator">·</span>{" "}
                    <span className="cockpit-read-file-meta-part">{read.size.label}</span>
                  </span>
                </article>
              ))}
            </div>
          )}
        </section>

        <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-context task-cockpit-skills-widget">
          <div className="cockpit-session-widget-header">
            <div>
              <h3>Skills & commands read</h3>
              <p>
                {contextLoads.length === 0
                  ? "No skill or command files detected in read activity."
                  : "Skills and slash-command docs detected from read tool activity."}
              </p>
            </div>
            {contextLoads.length > 0 ? (
              <div
                className="cockpit-session-widget-count-group"
                aria-label="Skills and commands read totals"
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
            <div className="cockpit-read-files-empty">No skills or commands read yet.</div>
          ) : (
            <div className="task-cockpit-skill-list">
              {contextLoads.map((load) => (
                <article
                  key={`${load.kind}:${load.name}`}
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
                    <span className="cockpit-read-file-meta-part">{load.size.label}</span>
                  </span>
                </article>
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
              {failedToolCalls.slice(0, 6).map((call) => (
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

        <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-tools task-cockpit-largest-results-widget">
          <div className="cockpit-session-widget-header">
            <div>
              <h3>Largest tool results</h3>
              <p>
                {largestToolResults.completedResultCount === 0
                  ? "Completed non-read Pi RPC tool results appear here once exact result sizes are available."
                  : "Top 10 completed non-read Pi RPC tool results ranked by exact bytes only."}
              </p>
            </div>
            {largestToolResults.completedResultCount > 0 ? (
              <div
                className="cockpit-session-widget-count-group"
                aria-label="Largest tool result totals"
              >
                <span className="cockpit-session-widget-count">
                  {largestToolResults.rows.length} shown
                </span>
                {largestToolResults.unavailableResultCount > 0 ? (
                  <span className="cockpit-session-widget-count">
                    {largestToolResults.unavailableResultCount} size unavailable
                  </span>
                ) : null}
              </div>
            ) : null}
          </div>
          {largestToolResults.completedResultCount === 0 ? (
            <div className="cockpit-read-files-empty">
              No non-read tool results captured for this Pi session.
            </div>
          ) : largestToolResults.rows.length === 0 ? (
            <div className="cockpit-read-files-empty">
              Tool results exist, but none have exact result-size data available.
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
      </div>
    </div>
  );
}
