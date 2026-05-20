import { DiffEditor } from "@monaco-editor/react";
import { parseEditDiff } from "../lib/piEditDiffParser";

/**
 * Renders a pi CLI edit diff with Monaco's DiffEditor for character-level highlighting.
 */
export function EditDiffViewer({ diffText, filePath }: { diffText: string; filePath: string }) {
  const { original, modified } = parseEditDiff(diffText);
  const language = filePath ? filePath.split(".").pop()?.toLowerCase() ?? "text" : "text";
  const lineCount = Math.max(original.split("\n").length, modified.split("\n").length);
  return (
    <DiffEditor
      height={Math.min(400, Math.max(80, lineCount * 19))}
      original={original}
      modified={modified}
      language={language}
      theme="vs-dark"
      options={{
        readOnly: true,
        minimap: { enabled: false },
        scrollbar: { verticalScrollbarSize: 6, horizontalScrollbarSize: 6, useShadows: false },
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        fontSize: 12,
        automaticLayout: true,
        renderSideBySide: false,
      }}
    />
  );
}
