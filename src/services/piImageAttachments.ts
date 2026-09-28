import { piRpcCreateTempImageAttachment, piRpcDeleteTempImageAttachment } from "./piRpc";

export type PendingPiImageAttachment = {
  id: string;
  name: string | null;
  mimeType: string;
  byteSize: number;
  tempPath: string;
  previewUrl: string;
};

export type PiRpcImageAttachmentRef = {
  tempPath: string;
  mimeType: string;
};

type ClipboardItemLike = {
  kind?: string;
  type?: string;
  getAsFile?: () => File | null;
};

type ClipboardDataLike = {
  items?: ArrayLike<ClipboardItemLike> | null;
  files?: ArrayLike<File> | null;
};

type ClipboardPasteEventLike = {
  clipboardData?: ClipboardDataLike | null;
};

const SUPPORTED_IMAGE_MIME_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

function isSupportedPiClipboardImageMimeType(mimeType: string): boolean {
  return SUPPORTED_IMAGE_MIME_TYPES.has(mimeType.toLowerCase());
}

export function imageFilesFromClipboardPaste(event: ClipboardPasteEventLike): File[] {
  const clipboardData = event.clipboardData;
  if (!clipboardData) return [];

  const files: File[] = [];
  const seen = new Set<File>();
  const items = Array.from(clipboardData.items ?? []);
  for (const item of items) {
    if (item.kind !== "file" || !isSupportedPiClipboardImageMimeType(item.type ?? "")) continue;
    const file = item.getAsFile?.();
    if (file && !seen.has(file)) {
      files.push(file);
      seen.add(file);
    }
  }

  const itemKeys = new Set(
    files.map((file) => JSON.stringify([file.name, file.type, file.size, file.lastModified])),
  );
  for (const file of Array.from(clipboardData.files ?? [])) {
    const key = JSON.stringify([file.name, file.type, file.size, file.lastModified]);
    if (isSupportedPiClipboardImageMimeType(file.type) && !seen.has(file) && !itemKeys.has(key)) {
      files.push(file);
      seen.add(file);
    }
  }

  return files;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error("Could not read pasted image."));
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const marker = ";base64,";
      const markerIndex = result.indexOf(marker);
      resolve(markerIndex === -1 ? result : result.slice(markerIndex + marker.length));
    };
    reader.readAsDataURL(blob);
  });
}

export async function createPendingPiImageAttachment(
  file: File,
): Promise<PendingPiImageAttachment> {
  const dataBase64 = await blobToBase64(file);
  const temp = await piRpcCreateTempImageAttachment({
    name: file.name || null,
    mimeType: file.type,
    dataBase64,
  });
  try {
    return { ...temp, previewUrl: URL.createObjectURL(file) };
  } catch {
    await piRpcDeleteTempImageAttachment(temp.tempPath);
    throw new Error("Could not prepare image preview.");
  }
}

export function piImageAttachmentRefs(
  attachments: readonly PendingPiImageAttachment[],
): PiRpcImageAttachmentRef[] {
  return attachments.map((attachment) => ({
    tempPath: attachment.tempPath,
    mimeType: attachment.mimeType,
  }));
}

export function piImageAttachmentActivityLabel(count: number): string {
  return count === 1 ? "1 image attached" : `${count} images attached`;
}
