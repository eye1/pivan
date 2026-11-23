import { useEffect, useRef } from "react";
import {
  ActivityEntry,
  PiTextBody,
  type PiMarkdownLinkHandler,
} from "../../session-interaction/ui/PiActivityEntry";
import type { PiMarkdownFileReferenceResolver } from "../../session-interaction/domain/piMarkdown";
import type {
  AiActivityBrowserItem,
  AiActivityBrowserModel,
  AiActivityCategory,
  AiActivityMessageCategory,
  AiActivityToolCallItem,
} from "../domain/aiActivityBrowser";
import type { PiRpcActivityEntry } from "../../../shared/piActivity";
import type { CockpitAiToolGroup, CockpitAiToolGroups } from "../../../shared/cockpitAiToolGroups";
import { formatAiActivityRecordedTime } from "./aiActivityTime";

import { isHydratableActivityType } from "../../../shared/piRpcActivityLog";

type CompactEntry = Extract<PiRpcActivityEntry, { type: "compact" }>;

interface CockpitAiTracePaneProps {
  aiActivityBrowser: AiActivityBrowserModel;
  aiActivityEnabledCategories: Record<AiActivityMessageCategory, boolean>;
  setAiActivityCategoryEnabled: (category: AiActivityMessageCategory, enabled: boolean) => void;
  aiToolGroupsEnabled: CockpitAiToolGroups;
  aiToolGroupCounts: Record<CockpitAiToolGroup, number>;
  setAiToolGroupEnabled: (group: CockpitAiToolGroup, enabled: boolean) => void;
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
  durableSessionPath?: string | null;
  onOpenMarkdownLink: PiMarkdownLinkHandler;
  resolveFileReference?: PiMarkdownFileReferenceResolver;
}

function formatRecordedDuration(durationMs: number): string {
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  if (durationMs < 60_000) {
    const seconds = durationMs / 1000;
    return `${seconds.toFixed(seconds < 10 ? 1 : 0)} s`;
  }
  const totalSeconds = Math.round(durationMs / 1000);
  const totalMinutes = Math.floor(totalSeconds / 60);
  if (totalMinutes < 60) return `${totalMinutes}m ${String(totalSeconds % 60).padStart(2, "0")}s`;
  return `${Math.floor(totalMinutes / 60)}h ${totalMinutes % 60}m`;
}

function compactActivityEntryById(activityLog: PiRpcActivityEntry[], compactId: string) {
  return activityLog.find(
    (entry): entry is CompactEntry => entry.type === "compact" && entry.id === compactId,
  );
}

// Left/Right are ignored while focus sits in a control that owns arrow keys (text entry,
// selects, sliders, lists, menus, scrollable focusables). Checkboxes and buttons keep them.
const ARROW_OWNING_TARGET_SELECTOR = [
  'input:not([type="checkbox"]):not([type="button"]):not([type="submit"]):not([type="reset"])',
  "select",
  "textarea",
  '[contenteditable]:not([contenteditable="false"])',
  '[role="textbox"], [role="combobox"], [role="listbox"], [role="menu"], [role="menubar"]',
  '[role="radiogroup"], [role="slider"], [role="spinbutton"], [role="tablist"], [role="tree"], [role="grid"]',
  '[tabindex]:not([tabindex="-1"])',
].join(", ");

/** Arrow browsing applies when focus is unset or inside the cockpit, and never beside an open dialog. */
function isAiTraceArrowScope(target: EventTarget | null, pane: HTMLElement): boolean {
  if (document.querySelector('[aria-modal="true"]')) return false;
  const element = target instanceof Element ? target : null;
  if (!element || element === document.body || element === document.documentElement) return true;
  const scope = pane.closest(".task-cockpit-pane") ?? pane;
  return scope.contains(element) && !element.matches(ARROW_OWNING_TARGET_SELECTOR);
}

export function CockpitAiTracePane({
  aiActivityBrowser,
  aiActivityEnabledCategories,
  setAiActivityCategoryEnabled,
  aiToolGroupsEnabled,
  aiToolGroupCounts,
  setAiToolGroupEnabled,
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
  durableSessionPath = null,
  onOpenMarkdownLink,
  resolveFileReference,
}: CockpitAiTracePaneProps) {
  const paneRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function handleArrowBrowse(event: KeyboardEvent) {
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      if (
        event.defaultPrevented ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey ||
        event.shiftKey ||
        event.isComposing ||
        !paneRef.current
      )
        return;
      if (!isAiTraceArrowScope(event.target, paneRef.current)) return;
      const direction = event.key === "ArrowLeft" ? "older" : "newer";
      if (direction === "older" ? !hasOlderAiMessage : !hasNewerAiMessage) return;
      event.preventDefault();
      browseAiMessage(direction);
    }
    window.addEventListener("keydown", handleArrowBrowse);
    return () => window.removeEventListener("keydown", handleArrowBrowse);
  }, [browseAiMessage, hasOlderAiMessage, hasNewerAiMessage]);
  function renderFilterToggle(
    label: string,
    count: number,
    checked: boolean,
    onChange: (enabled: boolean) => void,
  ) {
    return (
      <label className="secondary-button compact-button task-cockpit-ai-category-toggle">
        <input
          type="checkbox"
          checked={checked}
          onChange={(event) => onChange(event.currentTarget.checked)}
        />
        <span>
          {label} {count}
        </span>
      </label>
    );
  }

  function renderAiActivityToggle(
    category: AiActivityMessageCategory,
    label: string,
    count: number,
  ) {
    return renderFilterToggle(label, count, aiActivityEnabledCategories[category], (enabled) =>
      setAiActivityCategoryEnabled(category, enabled),
    );
  }

  function renderAiToolGroupToggle(group: CockpitAiToolGroup, label: string) {
    return renderFilterToggle(
      label,
      aiToolGroupCounts[group],
      aiToolGroupsEnabled[group],
      (enabled) => setAiToolGroupEnabled(group, enabled),
    );
  }

  function renderAiActivityCategoryControls() {
    return (
      <div className="task-cockpit-ai-category-controls" aria-label="AI activity filters">
        {renderAiActivityToggle("assistant", "Assistant", aiMessageCounts.assistant)}
        {renderAiActivityToggle("thinking", "Thinking", aiMessageCounts.thinking)}
        {renderAiToolGroupToggle("read", "Read")}
        {renderAiToolGroupToggle("write", "Write/Edit")}
        {renderAiToolGroupToggle("other", "Other tools")}
        {renderAiActivityToggle("operator", "Operator messages", aiMessageCounts.operator)}
      </div>
    );
  }

  function renderAiBrowseControls() {
    const isLatestActive = isAiPinnedToLatest && (!selectedAiMessage || isShowingLatestAiMessage);
    return (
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
          disabled={isLatestActive}
          aria-label="Show latest AI message"
        >
          Latest
        </button>
      </div>
    );
  }

  function renderRecordedTime(ts: number) {
    const recorded = formatAiActivityRecordedTime(ts);
    return recorded ? (
      <span className="task-cockpit-ai-recorded-time">
        Recorded <time dateTime={recorded.iso}>{recorded.label}</time>
      </span>
    ) : (
      <span className="task-cockpit-ai-recorded-time">Recorded time unavailable</span>
    );
  }

  function renderCompactHydrationAction(entry: CompactEntry | undefined) {
    if (!entry || entry.hydratedEntry) return null;
    const supported = isHydratableActivityType(entry.originalType);
    const foreignRef =
      entry.hydrateRef && durableSessionPath && entry.hydrateRef.sessionPath !== durableSessionPath;
    const available = supported && !foreignRef && Boolean(entry.hydrateRef || durableSessionPath);
    if (!available)
      return (
        <p className="pi-entry-meta">
          Original unavailable —{" "}
          {foreignRef
            ? "reference belongs to another session"
            : supported
              ? "no saved session path"
              : "unsupported activity type"}
          .
        </p>
      );
    // The selected original opens automatically (useCockpitActivityHydration); only a
    // failed attempt needs an explicit action.
    if (entry.hydrateStatus === "error")
      return (
        <>
          <p role="alert">
            Original unavailable: {entry.hydrateError || "Could not load saved output."}
          </p>
          <button
            type="button"
            className="secondary-button compact-button"
            onClick={() => onHydrateCompactEntry(entry.id)}
          >
            Retry original
          </button>
        </>
      );
    return (
      <p className="pi-entry-meta" role="status">
        Loading original…
      </p>
    );
  }

  function renderToolActivity(item: AiActivityToolCallItem) {
    return (
      <div
        className="task-cockpit-tool-call-body task-cockpit-ai-tool-call-browser"
        data-tool-name={item.name}
      >
        <div className="task-cockpit-tool-call-section">
          <strong>Input</strong>
          <div className="task-cockpit-tool-call-input-scroll">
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
                autoFollowToolContent={false}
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
        </div>
        <div className="task-cockpit-tool-call-section task-cockpit-tool-call-result">
          <strong>Result</strong>
          {item.recordedDuration ? (
            <span
              className="pi-entry-meta"
              title={
                item.recordedDuration.basis === "native-execution"
                  ? "Recorded native tool execution elapsed time; not CPU time."
                  : "Recorded observed tool elapsed time; not native execution or CPU time."
              }
              aria-label={`Elapsed time (${item.recordedDuration.basis === "native-execution" ? "native execution" : "observed"}): ${formatRecordedDuration(item.recordedDuration.durationMs)}`}
            >
              Elapsed: {formatRecordedDuration(item.recordedDuration.durationMs)}
            </span>
          ) : null}
          <div
            className="task-cockpit-tool-call-result-scroll"
            data-testid="task-cockpit-tool-call-result-scroll"
          >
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
                {item.resultCompactEntry.resultMeta || item.resultCompactEntry.meta ? (
                  <p className="pi-entry-meta">
                    {item.resultCompactEntry.meta ?? item.resultCompactEntry.resultMeta}
                  </p>
                ) : null}
                {renderCompactHydrationAction(item.resultCompactEntry)}
              </>
            ) : item.outputStreamingEntry ? (
              <ActivityEntry
                entry={item.outputStreamingEntry}
                isStreaming={true}
                collapsed={false}
                isRunning={isLivePiRpcRunning}
              />
            ) : (
              <span>Waiting for Pi RPC result…</span>
            )}
          </div>
        </div>
      </div>
    );
  }

  const selectedIsMessage = selectedAiMessage?.kind === "message";
  const selectedIsTool = selectedAiMessage?.kind === "tool";

  return (
    <section ref={paneRef} className="cockpit-session-widget task-cockpit-ai-message-tab-widget">
      <div className="cockpit-session-widget-header">
        <div>
          <h3>AI Trace</h3>
          <p>
            {selectedAiMessage
              ? selectedAiMessageIsStreaming
                ? "Live preview from the current Pi response."
                : selectedIsTool
                  ? `Browsing ${selectedAiMessage.name} tool-call activity from the live AI session.`
                  : selectedAiMessage.category === "operator"
                    ? selectedAiMessage.isCompacted
                      ? "Retained compact summary of a captured operator message."
                      : isShowingLatestAiMessage
                        ? "Newest captured operator message from the live AI session."
                        : "Browsing a prior captured operator message from the live AI session."
                    : isShowingLatestAiMessage
                      ? selectedAiMessage.category === "assistant"
                        ? "Newest completed assistant output from the live AI session."
                        : "Newest completed thinking output from the live AI session."
                      : `Browsing prior ${selectedAiMessage.label.toLowerCase()} output from the live AI session.`
              : "Assistant, thinking, tool-call, or operator activity appears here when enabled and captured."}
          </p>
        </div>
        {aiActivityBrowser.items.length > 0 || !isAiPinnedToLatest
          ? renderAiBrowseControls()
          : null}
      </div>
      {selectedAiMessage ? (
        <div
          key={selectedAiMessage.id}
          data-ai-item-id={selectedAiMessage.id}
          className="task-cockpit-ai-message-card task-cockpit-ai-message-card-full"
        >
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
                      text={
                        selectedAiMessage.body ||
                        (selectedAiMessage.category === "operator"
                          ? "(Empty captured operator message)"
                          : "")
                      }
                      renderMarkdown={true}
                      onOpenMarkdownLink={onOpenMarkdownLink}
                      resolveFileReference={resolveFileReference}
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
              {renderRecordedTime(selectedAiMessage.ts)}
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
            </div>
          </div>
        </div>
      ) : (
        <>
          <div className="cockpit-read-files-empty">
            {isAiPinnedToLatest
              ? "No activity captured for the currently enabled categories."
              : "Selected activity is unavailable in this session. Choose Latest to resume following."}
          </div>
          <div className="task-cockpit-ai-message-actions task-cockpit-ai-message-empty-actions">
            {renderAiActivityCategoryControls()}
          </div>
        </>
      )}
    </section>
  );
}
