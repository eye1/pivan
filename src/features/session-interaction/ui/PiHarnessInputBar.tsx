import React from "react";
import type { PendingPiImageAttachment } from "../../../services/piImageAttachments";
import { attachmentOnlyLabel } from "../application/inputCommands";
import type { QueuedInputControls } from "../hooks/useQueuedInput";
import type { ComposerAttachment } from "../hooks/useComposerAttachments";

interface AutocompleteItem {
  name: string;
  description: string;
  source: string;
}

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

function PendingAttachments({
  items,
  onRemove,
}: {
  items: readonly ComposerAttachment[];
  onRemove?: (id: string) => void;
}) {
  if (!items.length) return null;
  const kind = items.every((attachment) => attachment.mimeType) ? "image attachment" : "attachment";
  return (
    <div
      className="pi-pending-attachments"
      aria-label={`${items.length} pending ${kind}${items.length === 1 ? "" : "s"}`}
    >
      {items.map((attachment, index) => {
        const label = attachment.name?.trim() || `Pasted image ${index + 1}`;
        return (
          <div className="pi-pending-attachment" key={attachment.id}>
            {attachment.previewUrl && (
              <img className="pi-pending-attachment-preview" src={attachment.previewUrl} alt="" />
            )}
            <div className="pi-pending-attachment-details">
              <span className="pi-pending-attachment-name" title={label}>
                {label}
              </span>
              <span className="pi-pending-attachment-meta">
                {attachment.mimeType ? `${attachment.mimeType} · ` : ""}
                {formatAttachmentSize(attachment.byteSize)}
              </span>
            </div>
            <button
              type="button"
              className="secondary-button compact-button pi-pending-attachment-remove"
              aria-label={`Remove ${label}`}
              onClick={() => onRemove?.(attachment.id)}
            >
              Remove
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function PiHarnessInputBar({
  inputRef,
  acRef,
  inputText,
  isConnected,
  endedNotice,
  isRunning,
  isCompacting,
  showAutocomplete,
  autocompleteItems,
  autocompleteIdx,
  pendingImageAttachments = [],
  attachments = pendingImageAttachments,
  dropStatus,
  dropPreparing = false,
  queue,
  onInputChange,
  onSelect,
  onKeyDown,
  onPaste,
  onSend,
  onSteer,
  onRemoveImageAttachment,
}: {
  inputRef: React.RefObject<HTMLTextAreaElement | null>;
  acRef: React.RefObject<HTMLDivElement | null>;
  inputText: string;
  isConnected: boolean;
  endedNotice?: string;
  isRunning: boolean;
  isCompacting: boolean;
  showAutocomplete: boolean;
  autocompleteItems: AutocompleteItem[];
  autocompleteIdx: number;
  pendingImageAttachments?: readonly PendingPiImageAttachment[];
  attachments?: readonly ComposerAttachment[];
  dropStatus?: string;
  dropPreparing?: boolean;
  queue?: Pick<QueuedInputControls, "entry" | "notice" | "cancelQueued">;
  onInputChange: (value: string) => void;
  onSelect?: React.ReactEventHandler<HTMLTextAreaElement>;
  onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste?: React.ClipboardEventHandler<HTMLTextAreaElement>;
  onSend: () => void;
  onSteer: () => void;
  onRemoveImageAttachment?: (id: string) => void;
}) {
  const queuedInput = queue?.entry;
  const queueNotice = queue?.notice;
  const hasPendingAttachments = attachments.length > 0;
  const showQueueActions = isRunning && !isCompacting;
  const canSubmit = !dropPreparing && (Boolean(inputText.trim()) || hasPendingAttachments);
  const canQueue = isConnected && canSubmit && !queuedInput;
  const queuedLabel = queuedInput
    ? queuedInput.text || attachmentOnlyLabel(queuedInput.imageCount ?? 0, queuedInput.fileCount)
    : "";
  const placeholder = !isConnected
    ? (endedNotice ?? "Connecting...")
    : showQueueActions
      ? "Enter to queue · Option+Enter to steer"
      : "Type a message for pi...";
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
            <span className="pi-queued-input-text" title={queuedLabel}>
              {queuedLabel}
            </span>
            {queuedInput.text && queuedInput.fileCount ? (
              <span className="pi-queued-input-images">
                · {queuedInput.fileCount === 1 ? "1 file" : `${queuedInput.fileCount} files`}
              </span>
            ) : null}
            {queuedInput.text && queuedInput.imageCount ? (
              <span className="pi-queued-input-images">
                · {queuedInput.imageCount === 1 ? "1 image" : `${queuedInput.imageCount} images`}
              </span>
            ) : null}
            <button
              type="button"
              className="secondary-button compact-button"
              aria-label={`Edit queued ${queuedInput.mode === "steer" ? "steering" : "follow-up"} message: ${queuedLabel}`}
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
        {dropStatus && (
          <div className="pi-drop-status" role="status">
            {dropStatus}
          </div>
        )}
        <PendingAttachments items={attachments} onRemove={onRemoveImageAttachment} />
        <textarea
          ref={inputRef}
          className="pi-input-textarea"
          placeholder={placeholder}
          data-ended={endedNotice ? true : undefined}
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
      {showQueueActions ? (
        <div className="pi-input-actions">
          <button
            className="secondary-button"
            onClick={onSend}
            title="Queue as follow-up (Enter)"
            disabled={!canQueue}
          >
            Queue
          </button>
          <button
            className="secondary-button"
            onClick={onSteer}
            title="Steer the current turn (Option+Enter)"
            disabled={!canQueue}
          >
            Steer
          </button>
        </div>
      ) : (
        <button
          className="secondary-button"
          onClick={onSend}
          disabled={!isConnected || isCompacting || isRunning || !canSubmit}
        >
          Send
        </button>
      )}
    </div>
  );
}
