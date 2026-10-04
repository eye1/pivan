import { describe, expect, it } from "vitest";
import { imageFilesFromClipboardPaste } from "../features/session-interaction/adapters/piImageAttachments";

describe("pi image attachment paste helpers", () => {
  it("extracts multiple clipboard image file items in order", () => {
    const png = new File(["png"], "first.png", { type: "image/png" });
    const jpeg = new File(["jpeg"], "second.jpg", { type: "image/jpeg" });
    const text = new File(["text"], "note.txt", { type: "text/plain" });

    const files = imageFilesFromClipboardPaste({
      clipboardData: {
        items: [
          { kind: "file", type: "image/png", getAsFile: () => png },
          { kind: "file", type: "text/plain", getAsFile: () => text },
          { kind: "file", type: "image/jpeg", getAsFile: () => jpeg },
        ],
        files: [],
      },
    });

    expect(files).toEqual([png, jpeg]);
  });

  it("falls back to clipboard files and de-duplicates item-backed files", () => {
    const png = new File(["png"], "first.png", { type: "image/png" });
    const webp = new File(["webp"], "second.webp", { type: "image/webp" });

    const files = imageFilesFromClipboardPaste({
      clipboardData: {
        items: [{ kind: "file", type: "image/png", getAsFile: () => png }],
        files: [png, webp],
      },
    });

    expect(files).toEqual([png, webp]);
  });
});
