import React from "react";
import type { PendingPiImageAttachment } from "../../../services/piImageAttachments";
import type { QueuedInputControls } from "../hooks/useQueuedInput";

interface AutocompleteItem {
  name: string;
  description: string;
  source: string;
}

/** Return explicit static CSS class for autocomplete source badge (no template literals). */
function acSourceClass(source: string): string {
  switch (source) {
    case "extension":
      return "pi-ac-source-extension";
    case "prompt":
      return "pi-ac-source-prompt";
    case "skill":
      return "pi-ac-source-skill";
    case "agent-command":
      return "pi-ac-source-agent-command";
    case "claude-command":
      return "pi-ac-source-claude-command";
    default:
      return "pi-ac-source-builtin";
  }
}

function formatAttachmentSize(byteSize: number): string {
  if (byteSize < 1024) return `${byteSize} B`;
  const kib = byteSize / 1024;
  if (kib < 1024) return `${kib.toFixed(kib < 10 ? 1 : 0)} KiB`;
  const mib = kib / 1024;
  return `${mib.toFixed(mib < 10 ? 1 : 0)} MiB`;
}

export function PiHarnessInputBar({
  inputRef,
  acRef,
  inputText,
  isConnected,
  isRunning,
  isCompacting,
  showAutocomplete,
  autocompleteItems,
  autocompleteIdx,
  pendingImageAttachments = [],
  queue,
  onInputChange,
  onSelect,
  onKeyDown,
  onPaste,
  onSend,
  onRemoveImageAttachment,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  acRef: React.RefObject<HTMLDivElement | null>;
  inputText: string;
  isConnected: boolean;
  isRunning: boolean;
  isCompacting: boolean;
  showAutocomplete: boolean;
  autocompleteItems: AutocompleteItem[];
  autocompleteIdx: number;
  pendingImageAttachments?: readonly PendingPiImageAttachment[];
  queue?: Pick<QueuedInputControls, "entry" | "notice" | "cancelQueued">;
  onInputChange: (value: string) => void;
  onSelect?: React.ReactEventHandler<HTMLTextAreaElement>;
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onSend: () => void;
  onRemoveImageAttachment?: (id: string) => void;
}) {
  const queuedInput = queue?.entry;
  const queueNotice = queue?.notice;
  const hasPendingAttachments = pendingImageAttachments.length > 0;
  // While a turn runs, plain text may wait in Pi's queue, one message at a time.
  const canQueue = isRunning && !queuedInput && !hasPendingAttachments;
  return (
    <div className="pi-input-bar">
      {showAutocomplete && autocompleteItems.length > 0 && (
        <div className="pi-autocomplete" ref={acRef}>
          {autocompleteItems.map((item, i) => (
            <div
              key={item.name}
              className={`pi-autocomplete-item${i === autocompleteIdx ? " pi-autocomplete-selected" : ""}`}
              onMouseDown={(e) => {
                e.preventDefault();
                onInputChange(`/${item.name} `);
              }}
            >
              <span className={`pi-ac-source ${acSourceClass(item.source)}`}>
                {(item.source || "builtin").charAt(0).toUpperCase()}
              </span>
              <span className="pi-autocomplete-name">/{item.name}</span>
              {item.description && <span className="pi-autocomplete-desc">{item.description}</span>}
            </div>
          ))}
        </div>
      )}
      <div className="pi-input-stack">
        {queuedInput && (
          <div className="pi-queued-input" role="status">
            <span className="pi-queued-input-mode">
              {queuedInput.mode === "steer" ? "Steer" : "Follow-up"}
            </span>
            <span className="pi-queued-input-text" title={queuedInput.text}>
              {queuedInput.text}
            </span>
            <button
              type="button"
              className="secondary-button compact-button"
              aria-label={`Edit queued ${queuedInput.mode === "steer" ? "steering" : "follow-up"} message: ${queuedInput.text}`}
              disabled={queuedInput.status !== "queued"}
              onClick={queue?.cancelQueued}
            >
              Edit
            </button>
            <span className="pi-queued-input-hint">Esc to cancel</span>
          </div>
        )}
        {queueNotice && (
          <div className="pi-queued-input-notice" role="status">
            {queueNotice}
          </div>
        )}
        {hasPendingAttachments && (
          <div
            className="pi-pending-attachments"
            aria-label={`${pendingImageAttachments.length} pending image attachment${pendingImageAttachments.length === 1 ? "" : "s"}`}
          >
            {pendingImageAttachments.map((attachment, index) => {
              const label = attachment.name?.trim() || `Pasted image ${index + 1}`;
              return (
                <div className="pi-pending-attachment" key={attachment.id}>
                  <img
                    className="pi-pending-attachment-preview"
                    src={attachment.previewUrl}
                    alt=""
                    aria-hidden="true"
                  />
                  <div className="pi-pending-attachment-details">
                    <span className="pi-pending-attachment-name">{label}</span>
                    <span className="pi-pending-attachment-meta">
                      {attachment.mimeType} · {formatAttachmentSize(attachment.byteSize)}
                    </span>
                  </div>
                  <button
                    type="button"
                    className="secondary-button compact-button pi-pending-attachment-remove"
                    aria-label={`Remove ${label}`}
                    onClick={() => onRemoveImageAttachment?.(attachment.id)}
                  >
                    Remove
                  </button>
                </div>
              );
            })}
          </div>
        )}
        <textarea
          ref={inputRef}
          className="pi-input-textarea"
          placeholder={!isConnected ? "Connecting..." : "Type a message for pi..."}
          value={inputText}
          onChange={(e) => onInputChange(e.target.value)}
          onSelect={onSelect}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          disabled={!isConnected}
          rows={2}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="off"
          spellCheck={false}
          data-gramm="false"
          data-gramm_editor="false"
        />
      </div>
      <button
        className="secondary-button"
        onClick={onSend}
        title={canQueue ? "Queue as follow-up. Option+Enter queues steering." : undefined}
        disabled={
          !isConnected ||
          isCompacting ||
          (isRunning && !canQueue) ||
          (!inputText.trim() && !hasPendingAttachments)
        }
      >
        Send
      </button>
    </div>
  );
}
