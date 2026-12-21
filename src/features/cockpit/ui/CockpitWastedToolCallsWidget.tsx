import { useState, type ReactNode } from "react";
import type { AiSessionContext } from "../../../shared/aiSessionContext";
import { WASTE_KINDS, WASTE_KIND_LABELS } from "../../../shared/toolFailureClassification";
import { workspaceRelativePath } from "../../../utils";

const COLLAPSED_ROWS = 5;

function rateLabel(wasted: number, total: number): string {
  return `${wasted} wasted · ${((wasted / total) * 100).toFixed(1)}% of ${total}`;
}

/** Tool calls the model wasted through sloppy use; expected non-zero exits are only counted. */
export function CockpitWastedToolCallsWidget({
  aiSessionContext,
  workspaceRoot,
  onInspectTool,
  analysisButton,
}: {
  aiSessionContext: AiSessionContext;
  workspaceRoot: string | null;
  onInspectTool: (toolId: string) => void;
  analysisButton: (widget: "wastedToolCalls", hasRows: boolean) => ReactNode;
}) {
  const { wastedToolCalls, wasteKindCounts, toolCallCount, expectedExitCount } = aiSessionContext;
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? wastedToolCalls : wastedToolCalls.slice(0, COLLAPSED_ROWS);
  const kinds = WASTE_KINDS.filter((kind) => (wasteKindCounts[kind] ?? 0) > 0);
  const hasWaste = wastedToolCalls.length > 0;

  return (
    <section className="cockpit-session-widget task-cockpit-general-quadrant task-cockpit-general-quadrant-failed task-cockpit-failed-tools-widget">
      <div className="cockpit-session-widget-header">
        <h3 title="Calls that failed from sloppy tool use. Expected non-zero exits are not counted.">
          Wasted tool calls
        </h3>
        <div className="cockpit-session-widget-count-group">
          {analysisButton("wastedToolCalls", hasWaste)}
          {hasWaste ? (
            <span className="cockpit-session-widget-count">
              {rateLabel(wastedToolCalls.length, toolCallCount)}
            </span>
          ) : null}
        </div>
      </div>
      {kinds.length > 0 ? (
        <div className="task-cockpit-waste-kinds" aria-label="Wasted calls by kind">
          {kinds.map((kind) => (
            <span key={kind} className="cockpit-session-widget-count">
              {WASTE_KIND_LABELS[kind]} {wasteKindCounts[kind]}
            </span>
          ))}
        </div>
      ) : null}
      {toolCallCount === 0 ? (
        <div className="cockpit-read-files-empty">No tool calls yet.</div>
      ) : null}
      {toolCallCount > 0 && !hasWaste ? (
        <div className="cockpit-read-files-empty">No wasted calls · {toolCallCount} tool calls</div>
      ) : null}
      {hasWaste ? (
        <div
          className="task-cockpit-tool-call-list task-cockpit-failed-tool-list"
          aria-label="Wasted Pi RPC tool calls"
        >
          {rows.map((call) => (
            <button
              type="button"
              key={`${call.id}:${call.ts}`}
              className="task-cockpit-tool-call task-cockpit-failed-tool-call task-cockpit-tool-call-summary-row"
              title="Inspect tool call in AI Trace"
              aria-label={`Inspect wasted ${call.name} in AI Trace: ${call.summary} (${WASTE_KIND_LABELS[call.kind]})`}
              onClick={() => onInspectTool(call.toolId)}
            >
              <span className="task-cockpit-tool-call-headline">
                <span className="task-cockpit-tool-call-name">{call.name}</span>
                <span className="task-cockpit-tool-call-kind">{WASTE_KIND_LABELS[call.kind]}</span>
              </span>
              <span className="task-cockpit-tool-call-summary">
                {workspaceRelativePath(call.filePath ?? call.summary, workspaceRoot)}
              </span>
              <span className="task-cockpit-tool-call-status error">error</span>
              <span className="task-cockpit-tool-call-result-preview error">{call.result}</span>
            </button>
          ))}
        </div>
      ) : null}
      {wastedToolCalls.length > COLLAPSED_ROWS ? (
        <button
          type="button"
          className="task-cockpit-waste-toggle"
          aria-expanded={showAll}
          onClick={() => setShowAll((open) => !open)}
        >
          {showAll ? "Show fewer" : `Show all ${wastedToolCalls.length}`}
        </button>
      ) : null}
      {expectedExitCount > 0 ? (
        <div className="task-cockpit-waste-expected">
          {expectedExitCount} expected non-zero exits not counted
        </div>
      ) : null}
    </section>
  );
}
