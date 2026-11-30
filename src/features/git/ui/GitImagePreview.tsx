import { useState } from "react";
import type { GitPreview } from "../../../types/gitPreview";
import "./GitImagePreview.css";

export function GitImagePreview({ preview, path }: { preview: GitPreview; path: string }) {
  // Decode failure belongs to this mounted surface, not shared/persisted Git state.
  const [failedData, setFailedData] = useState<string | null>(null);
  if (preview.kind === "fallback") {
    return (
      <div className="git-image-preview" role="note">
        {preview.message}
      </div>
    );
  }
  const label = {
    "working-tree": "Current image — saved working tree",
    head: "Deleted image — HEAD version",
    index: "Current image — index",
    "deleted-index": "Deleted image — index version",
    "feature-head": "Current image — feature HEAD",
    "merge-base": "Deleted image — merge-base version",
  }[preview.source];
  const source = `data:${preview.mime};base64,${preview.data}`;
  return (
    <figure className="git-image-preview" aria-label="Git image preview">
      <figcaption>{label}</figcaption>
      {failedData === source ? (
        <div role="alert">Image preview unavailable: the browser could not decode this image.</div>
      ) : (
        <img
          src={source}
          alt={`${path.split("/").pop()} — ${label}`}
          onError={() => setFailedData(source)}
        />
      )}
    </figure>
  );
}
