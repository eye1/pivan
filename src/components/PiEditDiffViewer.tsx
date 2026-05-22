import { DiffEditor } from "@monaco-editor/react";
import { buildEditDiffModels } from "../lib/pi";
import { inferLanguage } from "../parsers";
import { useMonacoDiffWheelCapture } from "../hooks/useMonacoWheelCapture";

/**
 * Renders an edit tool diff directly from the tool input using Monaco's DiffEditor.
 */
export function EditDiffViewer({ input, filePath }: { input: unknown; filePath: string }) {
  const attachMonacoCapture = useMonacoDiffWheelCapture();
  const { original, modified } = buildEditDiffModels(input);
  const language = inferLanguage(filePath) || "text";
  const originalLines = original.split("\n").length;
  const modifiedLines = modified.split("\n").length;
  // Inline diff mode shows both old + new interleaved, so height is proportional to total content.
  // Match write preview sizing: compact for small diffs, capped for large ones.
  const totalLines = originalLines + modifiedLines;
  const editorHeight = Math.min(400, Math.max(100, totalLines * 18));
  return (
    <DiffEditor
      height={editorHeight}
      original={original}
      modified={modified}
      language={language}
      theme="vs-dark"
      onMount={attachMonacoCapture}
      options={{
        readOnly: true,
        minimap: { enabled: false },
        scrollbar: {
          verticalScrollbarSize: 6,
          horizontalScrollbarSize: 6,
          useShadows: false,
          handleMouseWheel: false,
        },
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        fontSize: 12,
        automaticLayout: true,
        wordWrap: "on",
        renderSideBySide: false,
        scrollBeyondLastLine: false,
      }}
    />
  );
}
