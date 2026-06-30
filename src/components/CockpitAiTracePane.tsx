import { ActivityEntry, PiTextBody, type PiMarkdownLinkHandler } from "./PiActivityEntry";
import type {
  AiActivityBrowserItem,
  AiActivityBrowserModel,
  AiActivityCategory,
  AiActivityToolCallItem,
} from "../lib/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../store/slices/piRpcSlice";

type CompactEntry = Extract<PiRpcActivityEntry, { type: "compact" }>;

interface CockpitAiTracePaneProps {
  aiActivityBrowser: AiActivityBrowserModel;
  aiActivityEnabledCategories: Record<AiActivityCategory, boolean>;
  setAiActivityCategoryEnabled: (category: AiActivityCategory, enabled: boolean) => void;
  aiMessageCounts: Record<AiActivityCategory, number>;
  browsableAiMessages: AiActivityBrowserItem[];
  selectedAiMessage: AiActivityBrowserItem | null;
  selectedAiMessageIsStreaming: boolean;
  selectedAiMessagePosition: number;
  isAiPinnedToLatest: boolean;
  isShowingLatestAiMessage: boolean;
  hasOlderAiMessage: boolean;
  hasNewerAiMessage: boolean;
  browseAiMessage: (direction: "older" | "newer") => void;
  pinLatestAiMessage: () => void;
  isLivePiRpcRunning: boolean;
  piRpcActivityLog: PiRpcActivityEntry[];
  onHydrateCompactEntry: (compactId: string) => void;
  onOpenMarkdownLink: PiMarkdownLinkHandler;
}

function compactActivityEntryById(activityLog: PiRpcActivityEntry[], compactId: string) {
  return activityLog.find(
    (entry): entry is CompactEntry => entry.type === "compact" && entry.id === compactId,
  );
}

export function CockpitAiTracePane({
  aiActivityBrowser,
  aiActivityEnabledCategories,
  setAiActivityCategoryEnabled,
  aiMessageCounts,
  browsableAiMessages,
  selectedAiMessage,
  selectedAiMessageIsStreaming,
  selectedAiMessagePosition,
  isAiPinnedToLatest,
  isShowingLatestAiMessage,
  hasOlderAiMessage,
  hasNewerAiMessage,
  browseAiMessage,
  pinLatestAiMessage,
  isLivePiRpcRunning,
  piRpcActivityLog,
  onHydrateCompactEntry,
  onOpenMarkdownLink,
}: CockpitAiTracePaneProps) {
  function renderAiActivityToggle(category: AiActivityCategory, label: string, count: number) {
    return (
      <label className="secondary-button compact-button task-cockpit-ai-category-toggle">
        <input
          type="checkbox"
          checked={aiActivityEnabledCategories[category]}
          onChange={(event) => setAiActivityCategoryEnabled(category, event.currentTarget.checked)}
        />
        <span>
          {label} {count}
        </span>
      </label>
    );
  }

  function renderAiActivityCategoryControls() {
    return (
      <div className="task-cockpit-ai-category-controls" aria-label="AI activity categories">
        {renderAiActivityToggle("assistant", "Assistant", aiMessageCounts.assistant)}
        {renderAiActivityToggle("thinking", "Thinking", aiMessageCounts.thinking)}
        {renderAiActivityToggle("tool", "Tool Calls", aiMessageCounts.tool)}
      </div>
    );
  }

  function renderCompactHydrationAction(entry: CompactEntry | undefined) {
    if (!entry?.hydrateRef || entry.hydratedEntry) return null;
    return (
      <button
        type="button"
        className="secondary-button compact-button"
        disabled={entry.hydrateStatus === "loading"}
        onClick={() => onHydrateCompactEntry(entry.id)}
      >
        {entry.hydrateStatus === "loading" ? "Loading original…" : "Expand original"}
      </button>
    );
  }

  function renderToolActivity(item: AiActivityToolCallItem) {
    const hasResult = Boolean(item.resultEntry || item.resultCompactEntry);
    const browserClassName = `task-cockpit-tool-call-body task-cockpit-ai-tool-call-browser${
      hasResult ? "" : " task-cockpit-ai-tool-call-browser-pending-result"
    }`;
    return (
      <div className={browserClassName}>
        <section className="task-cockpit-tool-call-section task-cockpit-ai-tool-call-section">
          <strong className="task-cockpit-ai-tool-call-section-label">Input</strong>
          <div className="task-cockpit-ai-tool-call-section-body">
            {item.inputEntry ? (
              <ActivityEntry
                entry={item.inputEntry}
                isStreaming={false}
                collapsed={false}
                defaultExpandedToolContent={true}
                isPendingTool={item.status === "running"}
                isRunning={isLivePiRpcRunning}
                onHydrateCompactEntry={onHydrateCompactEntry}
              />
            ) : item.streamingEntry ? (
              <ActivityEntry
                entry={item.streamingEntry}
                isStreaming={true}
                collapsed={false}
                defaultExpandedToolContent={true}
                isRunning={isLivePiRpcRunning}
              />
            ) : (
              <>
                <pre className="pi-entry-pre">{item.inputPreview}</pre>
                {renderCompactHydrationAction(item.inputCompactEntry)}
              </>
            )}
          </div>
        </section>
        <section className="task-cockpit-tool-call-section task-cockpit-tool-call-result task-cockpit-ai-tool-call-section">
          <strong className="task-cockpit-ai-tool-call-section-label">Result</strong>
          <div className="task-cockpit-ai-tool-call-section-body">
            {item.resultEntry ? (
              <ActivityEntry
                entry={item.resultEntry}
                isStreaming={false}
                collapsed={false}
                defaultExpandedToolContent={true}
                isRunning={isLivePiRpcRunning}
                onHydrateCompactEntry={onHydrateCompactEntry}
              />
            ) : item.resultCompactEntry ? (
              <>
                <pre className="pi-entry-pre">{item.resultPreview}</pre>
                {renderCompactHydrationAction(item.resultCompactEntry)}
              </>
            ) : (
              <span className="task-cockpit-ai-tool-call-pending-result">
                Waiting for Pi RPC result…
              </span>
            )}
          </div>
        </section>
      </div>
    );
  }

  const selectedIsMessage = selectedAiMessage?.kind === "message";
  const selectedIsTool = selectedAiMessage?.kind === "tool";

  return (
    <section className="cockpit-session-widget task-cockpit-ai-message-tab-widget">
      <div className="cockpit-session-widget-header">
        <div>
          <h3>AI Trace</h3>
          <p>
            {selectedAiMessage
              ? selectedAiMessageIsStreaming
                ? "Live preview from the current Pi response."
                : selectedIsTool
                  ? `Browsing ${selectedAiMessage.name} tool-call activity from the live Pi session.`
                  : isShowingLatestAiMessage
                    ? selectedAiMessage.category === "assistant"
                      ? "Newest completed assistant output from the live Pi session."
                      : "Newest completed thinking output from the live Pi session."
                    : `Browsing prior ${selectedAiMessage.label.toLowerCase()} output from the live Pi session.`
              : "Assistant, thinking, or tool-call activity appears here when enabled and captured."}
          </p>
        </div>
        {aiActivityBrowser.items.length > 0 ? (
          <div className="cockpit-session-widget-count-group" aria-label="AI message counts">
            <span className="cockpit-session-widget-count">
              Assistant {aiMessageCounts.assistant}
            </span>
            <span className="cockpit-session-widget-count">
              Thinking {aiMessageCounts.thinking}
            </span>
            <span className="cockpit-session-widget-count">Tool Calls {aiMessageCounts.tool}</span>
          </div>
        ) : null}
      </div>
      {selectedAiMessage ? (
        <div className="task-cockpit-ai-message-card task-cockpit-ai-message-card-full">
          <div className="task-cockpit-ai-message-body">
            {selectedIsMessage ? (
              <div className="task-cockpit-ai-message-markdown task-cockpit-ai-message-markdown-full">
                {selectedAiMessageIsStreaming ? (
                  <pre className="task-cockpit-ai-message-plain pi-entry-pre">
                    {selectedAiMessage.body}
                  </pre>
                ) : (
                  <div className="task-cockpit-ai-message-rich pi-entry-markdown">
                    <PiTextBody
                      text={selectedAiMessage.body}
                      renderMarkdown={true}
                      onOpenMarkdownLink={onOpenMarkdownLink}
                    />
                    {selectedAiMessage.compactId
                      ? renderCompactHydrationAction(
                          compactActivityEntryById(piRpcActivityLog, selectedAiMessage.compactId),
                        )
                      : null}
                  </div>
                )}
              </div>
            ) : selectedIsTool ? (
              renderToolActivity(selectedAiMessage)
            ) : null}
          </div>
          <div className="task-cockpit-ai-message-actions">
            <div className="task-cockpit-ai-message-status">
              <span>{isAiPinnedToLatest ? "Pinned to latest" : "Browsing history"}</span>
              <span>
                {selectedIsTool ? "Activity" : "Message"} {selectedAiMessagePosition} of{" "}
                {browsableAiMessages.length}
              </span>
              {selectedAiMessageIsStreaming ||
              selectedIsTool ||
              (selectedIsMessage && selectedAiMessage.isCompacted) ? (
                <span>
                  {selectedAiMessageIsStreaming
                    ? "Live preview"
                    : selectedIsTool
                      ? selectedAiMessage.status
                      : "Summary retained"}
                </span>
              ) : null}
            </div>
            <div
              className="task-cockpit-ai-message-controls task-cockpit-ai-message-controls-bottom"
              aria-label="AI activity controls"
            >
              {renderAiActivityCategoryControls()}
              <div className="task-cockpit-ai-browse-controls" aria-label="AI message browsing">
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => browseAiMessage("older")}
                  disabled={!hasOlderAiMessage}
                  aria-label="Previous AI message"
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={() => browseAiMessage("newer")}
                  disabled={!hasNewerAiMessage}
                  aria-label="Next AI message"
                >
                  Next
                </button>
                <button
                  type="button"
                  className="secondary-button compact-button"
                  onClick={pinLatestAiMessage}
                  disabled={isAiPinnedToLatest && isShowingLatestAiMessage}
                  aria-label="Show latest AI message"
                >
                  Latest
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="cockpit-read-files-empty">
            No activity captured for the currently enabled categories.
          </div>
          <div className="task-cockpit-ai-message-actions task-cockpit-ai-message-empty-actions">
            {renderAiActivityCategoryControls()}
          </div>
        </>
      )}
    </section>
  );
}
