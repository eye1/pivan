import { useEffect, useMemo, useReducer } from "react";
import type { ClipboardEvent } from "react";
import {
  createPendingPiImageAttachment,
  imageFilesFromClipboardPaste,
  type PendingPiImageAttachment,
} from "../../../services/piImageAttachments";
import { piRpcDeleteTempImageAttachment } from "../../../services/piRpc";

export type GuidedImageDraft = {
  id: number;
  name: string;
  attachment?: PendingPiImageAttachment;
  error?: string;
};

// One imperative owner for async resources; React only requests a fresh projection.
class ImageDraftOwner {
  entries: GuidedImageDraft[] = [];
  private sequence = 0;
  private active = true;
  constructor(
    private readonly changed: () => void,
    readonly workspaceRoot: string | undefined,
  ) {}

  activate() {
    this.active = true;
  }

  private dispose(attachment: PendingPiImageAttachment) {
    URL.revokeObjectURL(attachment.previewUrl);
    void piRpcDeleteTempImageAttachment(attachment.tempPath).catch(() => {
      // Never expose service diagnostics (which may contain image data).
      if (this.active) {
        this.entries.push({
          id: ++this.sequence,
          name: "Screenshot cleanup",
          error: "Temporary image cleanup failed. Close this dialog and retry later.",
        });
        this.changed();
      }
    });
  }

  clear() {
    const previous = this.entries;
    this.entries = [];
    previous.forEach((entry) => {
      if (entry.attachment) this.dispose(entry.attachment);
    });
    if (this.active) this.changed();
  }

  close() {
    this.active = false;
    this.clear();
  }

  remove(id: number) {
    const entry = this.entries.find((item) => item.id === id);
    this.entries = this.entries.filter((item) => item.id !== id);
    if (entry?.attachment) this.dispose(entry.attachment);
    this.changed();
  }

  rejectUnsupported() {
    if (this.entries.length >= 8) return;
    this.entries.push({
      id: ++this.sequence,
      name: "Unsupported screenshot",
      error: "Paste PNG, JPEG, GIF or WebP instead. Remove this entry to continue.",
    });
    this.changed();
  }

  add(files: File[]) {
    for (const file of files) {
      if (this.entries.length >= 8) break;
      const entry: GuidedImageDraft = { id: ++this.sequence, name: file.name || "Screenshot" };
      this.entries.push(entry);
      if (!file.size || file.size > 50 * 1024 * 1024) {
        entry.error = "Image must be nonempty and at most 50 MiB. Remove it and paste another.";
        continue;
      }
      void createPendingPiImageAttachment(file)
        .then((attachment) => {
          if (!this.active || !this.entries.includes(entry)) {
            this.dispose(attachment);
            return;
          }
          entry.attachment = attachment;
          this.changed();
        })
        .catch(() => {
          if (!this.active || !this.entries.includes(entry)) return;
          entry.error = "Could not prepare screenshot. Remove it and paste again.";
          this.changed();
        });
    }
    this.changed();
  }
}

export function useGuidedTaskImages(workspaceRoot: string | undefined) {
  const [, redraw] = useReducer((value: number) => value + 1, 0);
  // Replacing the owner prevents even the first render in a different workspace
  // from exposing the previous workspace's attachments.
  const owner = useMemo(() => new ImageDraftOwner(redraw, workspaceRoot), [workspaceRoot]);
  useEffect(() => {
    owner.activate();
    return () => owner.close();
  }, [owner]);
  const entries = owner.entries;
  return {
    entries,
    images: entries.flatMap(({ attachment }) =>
      attachment
        ? [
            {
              id: attachment.id,
              name: attachment.name,
              mimeType: attachment.mimeType,
              byteSize: attachment.byteSize,
              tempPath: attachment.tempPath,
            },
          ]
        : [],
    ),
    pending: entries.some((entry) => !entry.attachment && !entry.error),
    errors: entries.some((entry) => Boolean(entry.error)),
    remove: (id: number) => owner.remove(id),
    clear: () => owner.clear(),
    paste: (event: ClipboardEvent<HTMLTextAreaElement>) => {
      if (!owner.workspaceRoot) return;
      const files = imageFilesFromClipboardPaste(event);
      if (files.length) {
        // Suppress clipboard prose/paths before asynchronous preparation; keep the draft.
        event.preventDefault();
        owner.add(files);
      }
      const types = [
        ...Array.from(event.clipboardData.items ?? []).map((item) => item.type),
        ...Array.from(event.clipboardData.files ?? []).map((file) => file.type),
      ];
      if (
        types.some(
          (type) =>
            type.toLowerCase().startsWith("image/") &&
            !["image/png", "image/jpeg", "image/gif", "image/webp"].includes(type.toLowerCase()),
        )
      )
        owner.rejectUnsupported();
    },
  };
}
