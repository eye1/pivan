import { DiffEditor } from "@monaco-editor/react";
import { buildEditDiffModels } from "../lib/pi";
import { inferLanguage } from "../parsers";

/**
 * Renders an edit tool diff directly from the tool input using Monaco's DiffEditor.
 */
export function EditDiffViewer({ input, filePath }: { input: unknown; filePath: string }) {
  const { original, modified } = buildEditDiffModels(input);
  const language = inferLanguage(filePath) || "text";
  const originalLines = original.split("\n").length;
  const modifiedLines = modified.split("\n").length;
  // Inline diff mode shows both old + new interleaved, so height is proportional to total content
  const totalLines = originalLines + modifiedLines;
  return (
    <DiffEditor
      height={Math.min(700, Math.max(180, totalLines * 10))}
      original={original}
      modified={modified}
      language={language}
      theme="vs-dark"
      onMount={(editor) => {
        const domNode = editor.getContainerDomNode();
        if (!domNode) return;
        const originalEditor = editor.getOriginalEditor();
        const modifiedEditor = editor.getModifiedEditor();
        let wheelCaptureActive = false;
        const setWheelCaptureActive = (active: boolean) => {
          wheelCaptureActive = active;
          if (active) {
            modifiedEditor.focus();
          }
        };
        const setSharedScrollTop = (top: number) => {
          originalEditor.setScrollTop(top);
          modifiedEditor.setScrollTop(top);
        };
        const onWheel = (e: WheelEvent) => {
          if (wheelCaptureActive) {
            e.preventDefault();
            e.stopPropagation();
            const target = modifiedEditor.getScrollTop() + e.deltaY;
            setSharedScrollTop(target);
          }
        };
        const onMouseDown = () => {
          setWheelCaptureActive(true);
        };
        const onDocumentMouseDown = (e: MouseEvent) => {
          if (e.target instanceof Node && !domNode.contains(e.target)) {
            setWheelCaptureActive(false);
          }
        };
        const onKeyDown = (e: KeyboardEvent) => {
          if (e.key === "Escape" && wheelCaptureActive) {
            setWheelCaptureActive(false);
            (domNode.querySelector("textarea") as HTMLElement | null)?.blur();
          }
        };
        domNode.addEventListener("wheel", onWheel, { passive: false });
        domNode.addEventListener("mousedown", onMouseDown);
        domNode.addEventListener("keydown", onKeyDown);
        document.addEventListener("mousedown", onDocumentMouseDown, true);
        editor.onDidDispose(() => {
          domNode.removeEventListener("wheel", onWheel);
          domNode.removeEventListener("mousedown", onMouseDown);
          domNode.removeEventListener("keydown", onKeyDown);
          document.removeEventListener("mousedown", onDocumentMouseDown, true);
        });
      }}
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
