import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";
import type { AiSessionContext, FailedToolCallSummary } from "../lib/aiSessionContext";
import { LazyActivityDetails } from "./LazyActivityDetails";
import { workspaceRelativePath } from "../utils";

type CockpitToolCallEntry = {
  id: string;
  name: string;
  input: unknown;
  ts: number;
  result: Extract<PiRpcActivityEntry, { type: "tool-result" }> | null;
};

function toolInputPath(input: unknown): string | null {
  const raw = input as Record<string, unknown> | undefined;
  const path = raw?.file_path ?? raw?.path;
  return typeof path === "string" && path ? path : null;
}

function toolInputSummary(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  const path = toolInputPath(input);
  if (path) return path;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  if (name === "bash") return "shell command";
  try {
    const json = JSON.stringify(input ?? {});
    return json.length > 120 ? `${json.slice(0, 120)}…` : json;
  } catch {
    return "tool input";
  }
}

function formatToolInput(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  const command = raw?.command;
  if (typeof command === "string" && command) return command;
  if (name.toLowerCase() === "bash") return toolInputSummary(name, input);
  try {
    return JSON.stringify(input ?? {}, null, 2);
  } catch {
    return String(input ?? "");
  }
}

function toolCategoryLabel(name: string, input: unknown): string {
  const raw = input as Record<string, unknown> | undefined;
  if (name.toLowerCase() === "bash") return "shell";
  if (typeof raw?.query === "string") return "search";
  if (typeof raw?.url === "string") return "network";
  if (toolInputPath(input)) return "file";
  return "tool";
}

function truncatePreview(text: string, maxChars = 560): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars).trimEnd()}…`;
}

function formatToolResultPreview(call: CockpitToolCallEntry, maxChars = 180): string {
  if (!call.result) return "Still running";
  const text =
    call.result.resultMeta ?? call.result.content ?? (call.result.isError ? "failed" : "completed");
  return truncatePreview(text, maxChars);
}

function formatToolResultDetails(
  result: Extract<PiRpcActivityEntry, { type: "tool-result" }>,
): string {
  const parts = [result.resultMeta, result.content].filter(
    (part): part is string => typeof part === "string" && part.trim().length > 0,
  );
  return parts.length > 0 ? parts.join("\n\n") : result.isError ? "failed" : "completed";
}

function buildCockpitToolCallEntries(log: PiRpcActivityEntry[]): CockpitToolCallEntry[] {
  const resultsByToolId = new Map<string, Extract<PiRpcActivityEntry, { type: "tool-result" }>>();
  for (const entry of log) {
    if (entry.type === "tool-result") resultsByToolId.set(entry.toolUseId, entry);
  }
  return log
    .filter(
      (entry): entry is Extract<PiRpcActivityEntry, { type: "tool-use" }> =>
        entry.type === "tool-use",
    )
    .map((entry) => ({
      id: entry.id,
      name: entry.name,
      input: entry.input,
      ts: entry.ts,
      result: resultsByToolId.get(entry.id) ?? null,
    }))
    .sort((left, right) => right.ts - left.ts);
}

function CockpitToolCallBody({ call }: { call: CockpitToolCallEntry }) {
  return (
    <div className="task-cockpit-tool-call-body">
      <div className="task-cockpit-tool-call-section">
        <strong>Input</strong>
        <pre>{formatToolInput(call.name, call.input)}</pre>
      </div>
      {call.result ? (
        <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
          <strong>Result</strong>
          <pre>{formatToolResultDetails(call.result)}</pre>
        </div>
      ) : (
        <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result pending">
          <strong>Result</strong>
          <span>Waiting for Pi RPC result…</span>
        </div>
      )}
    </div>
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
  onOpenReadFile,
}: {
  piRpcActivityLog: PiRpcActivityEntry[];
  aiSessionContext: AiSessionContext;
  workspaceRoot: string | null;
  onOpenReadFile: (path: string) => void;
}) {
  const cockpitToolCalls = buildCockpitToolCallEntries(piRpcActivityLog);
  const failedToolCalls = aiSessionContext.failedToolCalls;
  const contextLoads = aiSessionContext.contextLoads;
  const contextLoadTotalSize = aiSessionContext.contextLoadTotalSize;
  const markdownReads = aiSessionContext.markdownReads;
  const markdownReadTotalSize = aiSessionContext.markdownReadTotalSize;

  return (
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

      <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-tools task-cockpit-tool-calls-widget">
        <div className="cockpit-session-widget-header">
          <div>
            <h3>Tool calls</h3>
            <p>
              {cockpitToolCalls.length === 0
                ? "Pi RPC tool calls appear here as the session runs."
                : "Collapsed Pi RPC tool-call entries from the whole live session."}
            </p>
          </div>
          {cockpitToolCalls.length > 0 ? (
            <span className="cockpit-session-widget-count">
              {cockpitToolCalls.length} call{cockpitToolCalls.length === 1 ? "" : "s"}
            </span>
          ) : null}
        </div>
        {cockpitToolCalls.length === 0 ? (
          <div className="cockpit-read-files-empty">
            No tool calls captured for this Pi session.
          </div>
        ) : (
          <div className="task-cockpit-tool-call-list" aria-label="Pi RPC tool calls">
            {cockpitToolCalls.map((call) => {
              const summary = toolInputSummary(call.name, call.input);
              const filePath = toolInputPath(call.input) ?? call.result?.filePath ?? null;
              return (
                <LazyActivityDetails
                  key={call.id}
                  className="task-cockpit-tool-call"
                  summaryClassName="task-cockpit-tool-call-summary-row"
                  summary={
                    <>
                      <span className="task-cockpit-tool-call-headline">
                        <span className="task-cockpit-tool-call-name">{call.name}</span>
                        <span className="task-cockpit-tool-call-kind">
                          {toolCategoryLabel(call.name, call.input)}
                        </span>
                      </span>
                      <span className="task-cockpit-tool-call-summary">
                        {filePath ? workspaceRelativePath(filePath, workspaceRoot) : summary}
                      </span>
                      <span
                        className={`task-cockpit-tool-call-status${call.result?.isError ? " error" : ""}`}
                      >
                        {call.result ? (call.result.isError ? "error" : "done") : "running"}
                      </span>
                      <span
                        className={`task-cockpit-tool-call-result-preview${call.result?.isError ? " error" : ""}`}
                      >
                        {formatToolResultPreview(call)}
                      </span>
                    </>
                  }
                >
                  <CockpitToolCallBody call={call} />
                </LazyActivityDetails>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
